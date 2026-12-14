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
	<-started
	for i := range 3 {
		mustSearch(t, s, fmt.Sprintf("query %d", i))
	}
	if !s.open {
		t.Fatal("three failures did not open the breaker")
	}
	close(release)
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

func TestIMSLPSearchRefundsOutboundTokenWhenSlotWaitTimesOut(t *testing.T) {
	s, upstream := testIMSLPSearcher(t, newFakeClock(), func(cfg *IMSLPSearchConfig) {
		cfg.Client.Timeout = 5 * time.Second
		cfg.OutboundRate, cfg.OutboundBurst, cfg.OutboundConcurrency = 1, 2, 1
		cfg.OutboundMaxWait = 50 * time.Millisecond
	})
	started, release := make(chan struct{}), make(chan struct{})
	upstream.set(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Query().Get("srsearch"), "slow") {
			close(started)
			<-release
		}
		replyJSON(clairDeLunePage)(w, r)
	})
	done := make(chan struct{})
	go func() {
		defer close(done)
		mustSearch(t, s, "slow query")
	}()
	releaseSlow := sync.OnceFunc(func() {
		close(release)
		<-done
	})
	t.Cleanup(releaseSlow)
	<-started
	// The only slot is busy: this caller times out waiting for it, before it
	// reserves a token, so the second token stays unused.
	if result := mustSearch(t, s, "waiting"); result.Status != IMSLPStatusUnavailable {
		t.Fatalf("slot wait: %+v", result)
	}
	releaseSlow()
	// The fake clock has not moved, so this only passes if the timed-out caller
	// left its token unused.
	if result := mustSearch(t, s, "next"); result.Status != IMSLPStatusReady {
		t.Fatalf("token lost by the timed-out caller: %+v", result)
	}
}

func TestIMSLPSearchOverlappingSlotTimeoutsKeepOutboundBudget(t *testing.T) {
	clock := newFakeClock()
	// Every slot wait arms a timer that only the test fires, so a caller stays
	// queued for the slot until the test lets its wait expire.
	armed := make(chan chan time.Time, 3)
	var (
		timersMu sync.Mutex
		timers   []chan time.Time
		draining bool
	)
	s, upstream := testIMSLPSearcher(t, clock, func(cfg *IMSLPSearchConfig) {
		// The slow request must stay in flight until the test releases it, so a
		// client timeout cannot free the outbound slot during coordination.
		cfg.Client.Timeout = 0
		cfg.OutboundRate, cfg.OutboundBurst, cfg.OutboundConcurrency = 10, 1, 1
		cfg.OutboundMaxWait = 250 * time.Millisecond
		// Waits do not move the clock, so reservations stay in the future.
		cfg.Sleep = func(context.Context, time.Duration) error { return nil }
		// No real time counts against the wait budget, so a scheduler stall
		// cannot make the final request look as if its budget had run out.
		cfg.since = func(time.Time) time.Duration { return 0 }
		cfg.newTimer = func(time.Duration) (<-chan time.Time, func() bool) {
			expire := make(chan time.Time, 1)
			timersMu.Lock()
			if draining {
				expire <- time.Time{}
			} else {
				timers = append(timers, expire)
			}
			timersMu.Unlock()
			armed <- expire
			return expire, func() bool { return true }
		}
	})
	started, release := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	releaseSlow := func() { releaseOnce.Do(func() { close(release) }) }
	upstream.set(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Query().Get("srsearch"), "slow") {
			close(started)
			<-release
		}
		replyJSON(clairDeLunePage)(w, r)
	})
	done := make(chan struct{})
	go func() {
		defer close(done)
		if _, err := s.search(context.Background(), "user-a", "slow query"); err != nil {
			t.Error(err)
		}
	}()
	var waiters sync.WaitGroup
	// Registered after the fake upstream's cleanup, so it runs first. Even when
	// the test fails early it expires every slot wait, joins the waiters and
	// frees the slow handler, so no goroutine outlives the test.
	t.Cleanup(func() {
		timersMu.Lock()
		draining = true
		for _, expire := range timers {
			select {
			case expire <- time.Time{}:
			default:
			}
		}
		timersMu.Unlock()
		waiters.Wait()
		releaseSlow()
		<-done
	})
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("slow request did not reach the fake upstream")
	}
	// The slow request holds the only slot and the only token. Two callers
	// wait for the slot together, so their waits overlap, and time out before
	// reserving a token, without reaching IMSLP.
	for _, query := range []string{"first waiter", "second waiter"} {
		waiters.Add(1)
		go func() {
			defer waiters.Done()
			result, err := s.search(context.Background(), "user-a", query)
			if err != nil || result.Status != IMSLPStatusUnavailable {
				t.Errorf("%s: %+v err=%v", query, result, err)
			}
		}()
	}
	// The slow request armed its timer first. Once both waiters have armed
	// theirs, both are queued for the slot, so letting them expire together
	// overlaps their waits.
	<-armed
	expire := [2]chan time.Time{}
	for i := range expire {
		select {
		case expire[i] = <-armed:
		case <-time.After(5 * time.Second):
			t.Fatalf("%d callers waiting for the outbound slot, want 2", i)
		}
	}
	for _, c := range expire {
		c <- clock.Now()
	}
	waiters.Wait()
	releaseSlow()
	<-done
	if tokens := s.outbound.TokensAt(clock.Now()); tokens < 0 {
		t.Fatalf("timed-out callers left the outbound budget at %v tokens", tokens)
	}
	// The slow request took the only token, so the next one waits 100ms for the
	// following token. Had the waiters kept theirs it would wait longer than
	// OutboundMaxWait and be refused.
	if result := mustSearch(t, s, "next"); result.Status != IMSLPStatusReady || upstream.hits.Load() != 2 {
		t.Fatalf("budget lost by the timed-out callers: %+v hits=%d", result, upstream.hits.Load())
	}
}

func TestIMSLPSearchRefusesBudgetExpiredWhileQueuedForOutboundLock(t *testing.T) {
	clock := newFakeClock()
	s, upstream := testIMSLPSearcher(t, clock, func(cfg *IMSLPSearchConfig) {
		cfg.OutboundRate, cfg.OutboundBurst, cfg.OutboundConcurrency = 1, 1, 1
		cfg.OutboundMaxWait = 50 * time.Millisecond
	})
	// Another caller holds the outbound lock, so this one takes the free slot
	// and then queues on the lock until its whole budget is spent.
	s.outboundMu.Lock()
	unlocked := false
	unlock := func() {
		if !unlocked {
			unlocked = true
			s.outboundMu.Unlock()
		}
	}
	t.Cleanup(unlock)
	type outcome struct {
		result IMSLPSearch
		err    error
	}
	queued := make(chan outcome, 1)
	go func() {
		result, err := s.search(context.Background(), "user-a", "queued")
		queued <- outcome{result, err}
	}()
	deadline := time.Now().Add(5 * time.Second)
	for len(s.slots) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("caller did not take the outbound slot")
		}
		time.Sleep(time.Millisecond)
	}
	time.Sleep(2 * s.cfg.OutboundMaxWait)
	unlock()
	select {
	case got := <-queued:
		if got.err != nil || got.result.Status != IMSLPStatusUnavailable || upstream.hits.Load() != 0 {
			t.Fatalf("expired budget: %+v err=%v hits=%d", got.result, got.err, upstream.hits.Load())
		}
	case <-time.After(5 * time.Second):
		t.Fatal("queued caller never returned")
	}
	if len(s.slots) != 0 {
		t.Fatal("refused caller kept the outbound slot")
	}
	// The fake clock has not moved, so this only passes if the refused caller
	// left the single burst token unused.
	if result := mustSearch(t, s, "next"); result.Status != IMSLPStatusReady || upstream.hits.Load() != 1 {
		t.Fatalf("token spent by the refused caller: %+v hits=%d", result, upstream.hits.Load())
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
