package app_test

import (
	"context"
	"testing"
	"time"

	"github.com/bitofbytes-io/noted/internal/app"
	"github.com/bitofbytes-io/noted/internal/auth"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func librarySetup(t *testing.T) (context.Context, *pgxpool.Pool, *app.Service) {
	t.Helper()
	ctx, pool := app.IntegrationPool(t, 0, 0)
	return ctx, pool, app.IntegrationService(t, pool)
}

func developmentUser(t *testing.T, ctx context.Context, pool *pgxpool.Pool) app.User {
	t.Helper()
	user, err := auth.NewService(pool, nil, time.Hour).EnsureDevelopmentUser(ctx, uuid.NewString()+"@example.test")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, user.ID); err != nil {
			t.Error(err)
		}
	})
	return user
}
