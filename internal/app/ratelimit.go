package app

import (
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// reserveWithin takes a token now or in the future and returns how long to wait
// for it. When that wait would exceed maxWait nothing is taken. A new limiter
// starts full. Callers sharing a limiter must serialize calls: cancelling
// restores nothing once a later reservation exists. The reservation is not
// returned because a granted one is never refunded.
func reserveWithin(lim *rate.Limiter, now time.Time, maxWait time.Duration) (time.Duration, bool) {
	res := lim.ReserveN(now, 1)
	if !res.OK() {
		return 0, false
	}
	wait := res.DelayFrom(now)
	if wait > maxWait {
		res.CancelAt(now)
		return 0, false
	}
	return wait, true
}

// userLimiter is a token bucket per user. A user's bucket is dropped once it
// has been idle for the idle period, so the map does not grow without bound.
// IMSLP search and Send to Noted each keep their own.
type userLimiter struct {
	rate  float64
	burst int
	idle  time.Duration
	now   func() time.Time

	mu        sync.Mutex
	users     map[string]*userBucket
	nextSweep time.Time
}

type userBucket struct {
	limiter *rate.Limiter
	seen    time.Time
}

func newUserLimiter(limit float64, burst int, idle time.Duration, now func() time.Time) *userLimiter {
	return &userLimiter{rate: limit, burst: burst, idle: idle, now: now, users: map[string]*userBucket{}}
}

func (l *userLimiter) allow(userID string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	// Sampled under the lock so timestamps reach AllowN in order; an older one
	// would move a limiter's refill time backward and count an interval twice.
	now := l.now()
	if !now.Before(l.nextSweep) {
		for id, user := range l.users {
			if now.Sub(user.seen) >= l.idle {
				delete(l.users, id)
			}
		}
		l.nextSweep = now.Add(l.idle)
	}
	user := l.users[userID]
	if user == nil {
		user = &userBucket{limiter: rate.NewLimiter(rate.Limit(l.rate), l.burst)}
		l.users[userID] = user
	}
	user.seen = now
	return user.limiter.AllowN(now, 1)
}
