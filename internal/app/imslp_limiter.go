package app

import (
	"context"
	"log/slog"
	"time"
)

// admit applies the circuit breaker. After the cooldown exactly one probe is
// let through; its outcome closes the breaker or keeps it open.
func (s *imslpSearcher) admit() (probe, ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.open {
		return false, true
	}
	if s.cfg.Now().Before(s.openUntil) || s.probing {
		return false, false
	}
	s.probing = true
	return true, true
}

func (s *imslpSearcher) abandonProbe(probe bool) {
	if !probe {
		return
	}
	s.mu.Lock()
	s.probing = false
	s.mu.Unlock()
}

func (s *imslpSearcher) record(probe bool, err error, retryAfter time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if probe {
		s.probing = false
	}
	if err == nil {
		// Only the half-open probe may close an open breaker: a request admitted
		// before it opened says nothing about the cooldown or Retry-After.
		if s.open && !probe {
			return
		}
		s.failures = 0
		if s.open {
			s.open = false
			slog.Info("IMSLP search resumed")
		}
		return
	}
	s.failures++
	if !s.open && s.failures < s.cfg.BreakerFailures && retryAfter == 0 {
		return
	}
	cooldown := s.cfg.BreakerCooldown
	if retryAfter > 0 {
		cooldown = retryAfter
	}
	if !s.open {
		slog.Warn("IMSLP search paused after upstream failures", "error", err, "pause", cooldown)
	}
	s.open = true
	if until := s.cfg.Now().Add(cooldown); until.After(s.openUntil) {
		s.openUntil = until
	}
}

// acquireOutbound shares IMSLP's request budget across all users. A request
// that would wait longer than OutboundMaxWait, for a slot and then a token
// together, is refused without calling IMSLP.
//
// The slot comes first so that no token is held while waiting for it: a
// reservation cancelled after later ones were made refunds nothing, so a caller
// that timed out holding a future token would leak it. Once the slot is held the
// token wait is bounded by what is left of OutboundMaxWait, and the wait that
// follows cannot fail.
func (s *imslpSearcher) acquireOutbound() (func(), bool) {
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), s.cfg.OutboundMaxWait)
	defer cancel()
	select {
	case s.slots <- struct{}{}:
	case <-ctx.Done():
		return nil, false
	}
	release := func() { <-s.slots }
	// Reserving and, when the wait is too long, cancelling must not interleave
	// with another caller's reservation, or the rejected token stays debited.
	// The budget is measured under the lock because queueing on it spends time.
	s.outboundMu.Lock()
	remaining := s.cfg.OutboundMaxWait - time.Since(start)
	if remaining <= 0 {
		s.outboundMu.Unlock()
		release()
		return nil, false
	}
	wait, ok := reserveWithin(s.outbound, s.cfg.Now(), remaining)
	s.outboundMu.Unlock()
	if !ok {
		release()
		return nil, false
	}
	if wait > 0 {
		// The caller's context is not used, so this only fails if Sleep does.
		if err := s.cfg.Sleep(context.Background(), wait); err != nil {
			release()
			return nil, false
		}
	}
	return release, true
}
