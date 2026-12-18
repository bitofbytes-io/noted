package app

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
)

const unreferencedKey = `NOT EXISTS(SELECT 1 FROM piece_pdfs WHERE storage_key=$1)
	AND NOT EXISTS(SELECT 1 FROM import_assets WHERE storage_key=$1)`

func queueKey(ctx context.Context, tx pgx.Tx, key string) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO asset_deletion_queue(storage_key)
		SELECT $1 WHERE `+unreferencedKey+`
		ON CONFLICT DO NOTHING`, key)
	return err
}

func collectOrphans(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		WITH removed AS (
			DELETE FROM import_assets a
			WHERE NOT EXISTS(SELECT 1 FROM draft_sources WHERE asset_id=a.id)
				AND NOT EXISTS(SELECT 1 FROM piece_sources WHERE asset_id=a.id)
			RETURNING storage_key
		)
		INSERT INTO asset_deletion_queue(storage_key)
		SELECT storage_key FROM removed
		WHERE NOT EXISTS(SELECT 1 FROM piece_pdfs f WHERE f.storage_key=removed.storage_key)
		ON CONFLICT DO NOTHING`)
	return err
}

// Release the write connection before recovery, even with a one-slot pool.
func (s *Service) rollbackObject(ctx context.Context, tx pgx.Tx, owner, key string) {
	// Detach from a cancelled upload and bound the entire recovery wait.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_ = tx.Rollback(ctx) //nolint:errcheck // Preserve the original write error.
	s.recoverWrite(ctx, owner, key)
}

func (s *Service) recoverWrite(ctx context.Context, owner, key string) {
	if err := s.queueAfterWrite(ctx, owner, key); err == nil {
		return
	}
	done := make(chan struct{})
	s.markerWrites.Go(func() {
		defer close(done)
		if err := s.store.DeferCleanup(owner, key); err != nil {
			slog.Error("failed to retain asset recovery work")
		}
	})
	select {
	case <-done:
	case <-ctx.Done():
		slog.Warn("asset recovery continuing after deadline")
	}
}

// WaitForAssetRecovery lets outstanding marker writes finish after HTTP
// handlers have drained. A stalled volume cannot extend the shutdown budget.
func (s *Service) WaitForAssetRecovery(ctx context.Context) error {
	done := make(chan struct{})
	go func() {
		s.markerWrites.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Filesystem calls cannot be cancelled. Share a stalled directory scan
// across cleanup ticks while continuing to process existing queue rows.
func (s *Service) retryDeferred(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	done := s.recoveryScan.DoChan("scan", func() (any, error) {
		return nil, s.store.RetryCleanup(ctx, s.queueAfterWrite)
	})
	select {
	case result := <-done:
		return result.Err
	case <-ctx.Done():
		return ctx.Err()
	}
}

// A failed COMMIT can mean its acknowledgement was lost. Only check
// references after acquiring the writer's lock, in a separate statement.
// Leave busy keys for a later pass without holding up other owners.
func (s *Service) queueAfterWrite(ctx context.Context, owner, key string) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var locked bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock(hashtextextended($1,1))`, owner).Scan(&locked); err != nil {
			return err
		}
		if !locked {
			return errors.New("asset writer still active")
		}
		return queueKey(ctx, tx, key)
	})
}

// Durable retries: deleting files happens only after committed references disappear.
func (s *Service) CleanupImports(ctx context.Context) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort transaction cleanup; keep the operation error and allow already-committed transactions.
	if _, err = tx.Exec(ctx, `DELETE FROM import_drafts WHERE updated_at<now()-interval '7 days'`); err != nil {
		return err
	}
	if err = collectOrphans(ctx, tx); err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	recoveryErr := s.retryDeferred(ctx)
	// Unreferenced opaque keys are never reused. Exclude live references
	// before limiting the batch so they cannot starve later entries.
	rows, err := s.pool.Query(ctx, `
		SELECT q.storage_key FROM asset_deletion_queue q
		WHERE NOT EXISTS (SELECT 1 FROM import_assets WHERE storage_key=q.storage_key)
			AND NOT EXISTS (SELECT 1 FROM piece_pdfs WHERE storage_key=q.storage_key)
		ORDER BY q.queued_at, q.storage_key LIMIT 100`)
	if err != nil {
		return err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, k := range keys {
		// Older writers could queue a key before COMMIT settled. Its
		// reference may have appeared while earlier files were deleted.
		var orphan bool
		if err = s.pool.QueryRow(ctx, `SELECT `+unreferencedKey, k).Scan(&orphan); err != nil {
			return err
		}
		if !orphan {
			continue
		}
		if err = s.store.Delete(ctx, k); err != nil {
			if _, retryErr := s.pool.Exec(ctx, `UPDATE asset_deletion_queue SET attempts=attempts+1, queued_at=now() WHERE storage_key=$1`, k); retryErr != nil {
				slog.Warn("recording asset deletion retry failed")
			}
			continue
		}
		if _, err = s.pool.Exec(ctx, `DELETE FROM asset_deletion_queue WHERE storage_key=$1`, k); err != nil {
			return err
		}
	}
	return recoveryErr
}

// RunImportCleanup cleans up every minute until ctx ends. A non-nil observe
// receives each run's result, except runs cut short by shutdown.
func (s *Service) RunImportCleanup(ctx context.Context, observe func(error)) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		err := s.CleanupImports(ctx)
		if observe != nil && ctx.Err() == nil {
			observe(err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
