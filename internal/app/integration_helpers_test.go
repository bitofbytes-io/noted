package app

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/bitofbytes-io/noted/internal/assets"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// IntegrationPool opens a pool for one test in app or app_test. Zero values
// leave the context without a deadline and the configured pool size unchanged.
func IntegrationPool(t *testing.T, timeout time.Duration, maxConns int32) (context.Context, *pgxpool.Pool) {
	t.Helper()
	dsn := os.Getenv("NOTED_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("NOTED_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	if timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, timeout)
		t.Cleanup(cancel)
	}
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if maxConns > 0 {
		config.MaxConns = maxConns
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return ctx, pool
}

func IntegrationService(t *testing.T, pool *pgxpool.Pool) *Service {
	t.Helper()
	store, err := assets.NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return NewService(pool, store)
}

func integrationOwner(t *testing.T, ctx context.Context, pool *pgxpool.Pool) string {
	t.Helper()
	id := uuid.NewString()
	if _, err := pool.Exec(ctx, `INSERT INTO users(id,email,display_name,auth_provider)
		VALUES($1,$2,'Integration tester','development')`, id, id+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		// Remove references before the user cascade deletes their import assets.
		for _, query := range []string{
			`DELETE FROM import_drafts WHERE user_id=$1`,
			`DELETE FROM pieces WHERE user_id=$1`,
			`DELETE FROM users WHERE id=$1`,
		} {
			if _, err := pool.Exec(context.Background(), query, id); err != nil {
				t.Error(err)
			}
		}
	})
	return id
}
