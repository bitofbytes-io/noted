package auth

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestIntegrationSessionActivity(t *testing.T) {
	url := os.Getenv("NOTED_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NOTED_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	email := uuid.NewString() + "@example.test"
	s := NewService(pool, []string{email}, time.Hour)
	user, err := s.EnsureDevelopmentUser(ctx, email)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(context.Background(), "DELETE FROM users WHERE id=$1", user.ID); err != nil {
			t.Error(err)
		}
	}()
	now := time.Now().UTC().Truncate(time.Microsecond)
	s.now = func() time.Time { return now }
	token, expiry, err := s.NewSession(ctx, user.ID, "tester", "")
	if err != nil {
		t.Fatal(err)
	}
	type activity struct {
		seen                        time.Time
		userVersion, sessionVersion string
	}
	read := func() activity {
		t.Helper()
		var a activity
		err := pool.QueryRow(ctx, `SELECT s.last_seen_at,u.xmin::text,s.xmin::text
			FROM user_sessions s JOIN users u ON s.user_id=u.id WHERE u.id=$1`, user.ID).
			Scan(&a.seen, &a.userVersion, &a.sessionVersion)
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	resolve := func() {
		t.Helper()
		request, stop := context.WithTimeout(ctx, 2*time.Second)
		defer stop()
		got, expires, err := s.ResolveSession(request, token)
		if err != nil || got.ID != user.ID || !expires.Equal(expiry) {
			t.Fatalf("session identity or expiry changed: %v", err)
		}
	}
	initial := read()
	if _, err := s.EnsureDevelopmentUser(ctx, email); err != nil {
		t.Fatal(err)
	}
	now = initial.seen.Add(5*time.Minute - time.Microsecond)
	resolve()
	if read() != initial {
		t.Fatal("ordinary requests rewrote the user or session")
	}

	now = now.Add(time.Microsecond)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }() //nolint:errcheck // Release the lock on test failure.
	if _, err := tx.Exec(ctx, "SELECT 1 FROM user_sessions WHERE user_id=$1 FOR UPDATE", user.ID); err != nil {
		t.Fatal(err)
	}
	resolve()
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if read() != initial {
		t.Fatal("updated a busy session")
	}
	resolve()
	refreshed := read()
	if !refreshed.seen.Equal(now) {
		t.Fatal("activity was not refreshed at five minutes")
	}
	resolve()
	if read() != refreshed {
		t.Fatal("rewrote a freshly refreshed session")
	}
	now = expiry
	if _, _, err := s.ResolveSession(ctx, token); !errors.Is(err, ErrNotAuthenticated) {
		t.Fatalf("expired session: %v", err)
	}
}
