package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestIMSLPSearchBreakerOpensAfterThreeFailuresAndProbesAfterCooldown(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, nil)
	upstream.set(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })
	for i := range 3 {
		if result := mustSearch(t, s, fmt.Sprintf("query %d", i)); result.Status != IMSLPStatusUnavailable {
			t.Fatalf("failure %d: %+v", i, result)
		}
	}
	if upstream.hits.Load() != 3 || !s.open {
		t.Fatalf("breaker after three failures: hits=%d open=%v", upstream.hits.Load(), s.open)
	}
	upstream.set(replyJSON(clairDeLunePage))
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusUnavailable || upstream.hits.Load() != 3 {
		t.Fatalf("open breaker called IMSLP: %+v hits=%d", result, upstream.hits.Load())
	}
	clock.Advance(59 * time.Second)
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusUnavailable || upstream.hits.Load() != 3 {
		t.Fatalf("breaker probed early: %+v hits=%d", result, upstream.hits.Load())
	}
	clock.Advance(time.Second)
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusReady || upstream.hits.Load() != 4 {
		t.Fatalf("half-open probe: %+v hits=%d", result, upstream.hits.Load())
	}
	if s.open || s.failures != 0 {
		t.Fatalf("successful probe did not close the breaker: open=%v failures=%d", s.open, s.failures)
	}
	if result := mustSearch(t, s, "Nocturne"); result.Status != IMSLPStatusReady || upstream.hits.Load() != 5 {
		t.Fatalf("closed breaker: %+v hits=%d", result, upstream.hits.Load())
	}
}

func TestIMSLPSearchLateSuccessDoesNotCloseOpenBreaker(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, func(cfg *IMSLPSearchConfig) {
		cfg.Client.Timeout = 5 * time.Second
	})
	started, release := make(chan struct{}), make(chan struct{})
	releaseSlow := sync.OnceFunc(func() { close(release) })
	t.Cleanup(releaseSlow)
	healthy := atomic.Bool{}
	upstream.set(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Query().Get("srsearch"), "slow") {
			close(started)
			<-release
			replyJSON(clairDeLunePage)(w, r)
			return
		}
		if healthy.Load() {
			replyJSON(clairDeLunePage)(w, r)
			return
		}
		w.WriteHeader(http.StatusBadGateway)
	})
	late := make(chan IMSLPSearch, 1)
	go func() {
		result, err := s.search(context.Background(), "user-a", "slow query")
		if err != nil {
			t.Error(err)
		}
		late <- result
	}()
	select {
	case <-started:
	case <-time.After(s.cfg.Client.Timeout):
		t.Fatal("timed out waiting for the slow IMSLP request to start")
	}
	for i := range 3 {
		mustSearch(t, s, fmt.Sprintf("query %d", i))
	}
	if !s.open {
		t.Fatal("three failures did not open the breaker")
	}
	releaseSlow()
	if result := <-late; result.Status != IMSLPStatusReady {
		t.Fatalf("in-flight request: %+v", result)
	}
	if !s.open || s.failures != 3 {
		t.Fatalf("a pre-admitted success closed the breaker: open=%v failures=%d", s.open, s.failures)
	}
	healthy.Store(true)
	before := upstream.hits.Load()
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusUnavailable || upstream.hits.Load() != before {
		t.Fatalf("breaker let a request through during cooldown: %+v", result)
	}
	clock.Advance(60 * time.Second)
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusReady || s.open {
		t.Fatalf("probe after cooldown: %+v open=%v", result, s.open)
	}
}

// outboundSearcher has one outbound slot and burst tokens refilled at rate per
// second on clock, which only the test and the token waits move. Built inside a
// synctest bubble, its slot wait runs on the bubble's clock instead.
func outboundSearcher(clock *fakeClock, rate float64, burst int) *imslpSearcher {
	return newIMSLPSearcher(IMSLPSearchConfig{
		Now:                 clock.Now,
		Sleep:               func(_ context.Context, d time.Duration) error { clock.Advance(d); return nil },
		OutboundRate:        rate,
		OutboundBurst:       burst,
		OutboundConcurrency: 1,
		OutboundMaxWait:     250 * time.Millisecond,
	})
}

func TestIMSLPOverlappingSlotTimeoutsKeepOutboundBudget(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		clock := newFakeClock()
		s := outboundSearcher(clock, 10, 1)
		release, ok := s.acquireOutbound()
		if !ok {
			t.Fatal("first caller refused")
		}
		// The first caller holds the only slot and the only token. Two callers
		// wait for the slot together and time out before reserving a token.
		start := time.Now()
		var waiters sync.WaitGroup
		for range 2 {
			waiters.Go(func() {
				if _, ok := s.acquireOutbound(); ok {
					t.Error("caller acquired the held slot")
				}
				if waited := time.Since(start); waited != s.cfg.OutboundMaxWait {
					t.Errorf("caller waited %v for the held slot, want %v", waited, s.cfg.OutboundMaxWait)
				}
			})
		}
		synctest.Wait()
		time.Sleep(s.cfg.OutboundMaxWait)
		waiters.Wait()
		release()
		// The token clock has not moved, so the next caller waits 100ms for the
		// following token, and longer for each token a timed-out caller kept.
		before := clock.Now()
		if _, ok := s.acquireOutbound(); !ok {
			t.Fatal("budget lost by the timed-out callers")
		}
		if waited := clock.Now().Sub(before); waited != 100*time.Millisecond {
			t.Fatalf("waited %v for the next outbound token", waited)
		}
	})
}

// A goroutine queued on a mutex is not durably blocked in a synctest bubble,
// so this wait runs on real time.
func TestIMSLPRefusesBudgetExpiredWhileQueuedForOutboundLock(t *testing.T) {
	clock := newFakeClock()
	s := outboundSearcher(clock, 1, 1)
	// Another caller holds the outbound lock, so this one takes the free slot
	// and then queues on the lock until its whole budget is spent.
	s.outboundMu.Lock()
	unlock := sync.OnceFunc(s.outboundMu.Unlock)
	t.Cleanup(unlock)
	acquired := make(chan bool, 1)
	go func() {
		_, ok := s.acquireOutbound()
		acquired <- ok
	}()
	// A caller stalled past its budget before the slot wait never takes the slot.
	deadline := time.Now().Add(5 * time.Second)
	for len(s.slots) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("caller did not take the outbound slot")
		}
		time.Sleep(time.Millisecond)
	}
	time.Sleep(2 * s.cfg.OutboundMaxWait)
	unlock()
	if <-acquired {
		t.Fatal("caller with an expired budget acquired the outbound slot")
	}
	if len(s.slots) != 0 {
		t.Fatal("refused caller kept the outbound slot")
	}
	if tokens := s.outbound.TokensAt(clock.Now()); tokens != 1 {
		t.Fatalf("refused caller left %v outbound tokens, want 1", tokens)
	}
}

func TestIMSLPSearchFailedProbeReopensBreaker(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, nil)
	upstream.set(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusServiceUnavailable) })
	for i := range 3 {
		mustSearch(t, s, fmt.Sprintf("query %d", i))
	}
	clock.Advance(60 * time.Second)
	mustSearch(t, s, "probe")
	mustSearch(t, s, "after probe")
	if upstream.hits.Load() != 4 || !s.open {
		t.Fatalf("failed probe: hits=%d open=%v", upstream.hits.Load(), s.open)
	}
}
func TestIMSLPSearchPerUserLimit(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, func(cfg *IMSLPSearchConfig) {
		cfg.UserRate, cfg.UserBurst = 0, 0
	})
	for i := range 4 {
		if _, err := s.search(context.Background(), "user-a", "Clair de lune"); err != nil {
			t.Fatalf("burst request %d: %v", i, err)
		}
	}
	if _, err := s.search(context.Background(), "user-a", "Clair de lune"); !errors.Is(err, ErrIMSLPThrottled) {
		t.Fatalf("fifth request in a burst: %v", err)
	}
	if _, err := s.search(context.Background(), "user-b", "Clair de lune"); err != nil {
		t.Fatalf("another user was throttled: %v", err)
	}
	clock.Advance(500 * time.Millisecond)
	if _, err := s.search(context.Background(), "user-a", "Clair de lune"); err != nil {
		t.Fatalf("token did not refill at 2/s: %v", err)
	}
	if upstream.hits.Load() != 1 {
		t.Fatalf("throttled or cached searches reached IMSLP: hits=%d", upstream.hits.Load())
	}
	clock.Advance(10 * time.Minute)
	mustSearch(t, s, "Clair de lune")
	s.users.mu.Lock()
	_, idleKept := s.users.users["user-b"]
	s.users.mu.Unlock()
	if idleKept {
		t.Fatal("idle user limiter was not expired")
	}
}

func TestIMSLPSearchOutboundLimitRefusesLongWaits(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, func(cfg *IMSLPSearchConfig) {
		cfg.OutboundRate, cfg.OutboundBurst = 0.25, 1
	})
	mustSearch(t, s, "one")
	if result := mustSearch(t, s, "two"); result.Status != IMSLPStatusUnavailable || upstream.hits.Load() != 1 {
		t.Fatalf("four-second wait was not refused: %+v hits=%d", result, upstream.hits.Load())
	}
	if s.failures != 0 {
		t.Fatal("a local wait limit counted as an upstream failure")
	}
	clock.Advance(3 * time.Second)
	before := clock.Now()
	if result := mustSearch(t, s, "two"); result.Status != IMSLPStatusReady || upstream.hits.Load() != 2 {
		t.Fatalf("short wait: %+v hits=%d", result, upstream.hits.Load())
	}
	if waited := clock.Now().Sub(before); waited != time.Second {
		t.Fatalf("waited %v for the next outbound token", waited)
	}
}

func TestIMSLPSearchHonoursUpstreamRetryAfter(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, nil)
	upstream.set(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "30")
		w.WriteHeader(http.StatusTooManyRequests)
	})
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusUnavailable || !s.open {
		t.Fatalf("upstream 429: %+v open=%v", result, s.open)
	}
	upstream.set(replyJSON(clairDeLunePage))
	clock.Advance(29 * time.Second)
	if mustSearch(t, s, "Clair de lune"); upstream.hits.Load() != 1 {
		t.Fatalf("called IMSLP during Retry-After: hits=%d", upstream.hits.Load())
	}
	clock.Advance(time.Second)
	if result := mustSearch(t, s, "Clair de lune"); result.Status != IMSLPStatusReady || upstream.hits.Load() != 2 {
		t.Fatalf("after Retry-After: %+v hits=%d", result, upstream.hits.Load())
	}

	if got := s.retryAfter("3600"); got != 60*time.Second {
		t.Fatalf("Retry-After cap = %v", got)
	}
	if got := s.retryAfter(""); got != 60*time.Second {
		t.Fatalf("missing Retry-After = %v", got)
	}
	date := clock.Now().Add(10 * time.Second).UTC().Format(http.TimeFormat)
	if got := s.retryAfter(date); got != 10*time.Second {
		t.Fatalf("HTTP-date Retry-After = %v", got)
	}
}
