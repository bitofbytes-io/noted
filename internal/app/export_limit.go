package app

import (
	"sync"
	"time"

	"golang.org/x/time/rate"
)

type ExportLimitError struct{ RetryAfter time.Duration }

func (*ExportLimitError) Error() string { return "library export limit reached" }

type exportUser struct {
	limiter *rate.Limiter
	active  bool
	seen    time.Time
}
type exportLimiter struct {
	mu        sync.Mutex
	users     map[string]*exportUser
	now       func() time.Time
	nextSweep time.Time
}

func newExportLimiter(now func() time.Time) *exportLimiter {
	return &exportLimiter{users: make(map[string]*exportUser), now: now}
}
func (l *exportLimiter) acquire(owner string) (func(), time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if !now.Before(l.nextSweep) {
		for id, u := range l.users {
			if !u.active && now.Sub(u.seen) >= 10*time.Minute {
				delete(l.users, id)
			}
		}
		l.nextSweep = now.Add(10 * time.Minute)
	}
	u := l.users[owner]
	if u == nil {
		u = &exportUser{limiter: rate.NewLimiter(rate.Every(5*time.Minute), 1)}
		l.users[owner] = u
	}
	u.seen = now
	if u.active {
		return nil, time.Second
	}
	res := u.limiter.ReserveN(now, 1)
	if wait := res.DelayFrom(now); wait > 0 {
		res.CancelAt(now)
		return nil, wait + time.Millisecond
	}
	u.active = true
	var once sync.Once
	return func() { once.Do(func() { l.mu.Lock(); defer l.mu.Unlock(); u.active = false; u.seen = l.now() }) }, 0
}
