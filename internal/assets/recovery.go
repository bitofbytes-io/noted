package assets

import (
	"context"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
)

// An empty marker is published in one filesystem operation. Its URL-safe
// name contains just the owner UUID and opaque object key, never a filename.
const cleanupPrefix = "cleanup-"

func (s *LocalStore) DeferCleanup(owner, key string) error {
	if uuid.Validate(owner) != nil || !keyPattern.MatchString(key) {
		return errors.New("invalid asset recovery identifiers")
	}
	name := cleanupPrefix + base64.RawURLEncoding.EncodeToString([]byte(owner+"\n"+key))
	dir, err := os.OpenRoot(filepath.Join(s.root, "temporary"))
	if err != nil {
		return err
	}
	file, err := dir.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	closeErr := dir.Close()
	if os.IsExist(err) {
		return closeErr
	}
	if err != nil {
		return err
	}
	return errors.Join(closeErr, file.Close())
}

// Keep markers on error, including cancellation and failed queue commits.
// Concurrent cleanup runs are safe because the database queue is idempotent.
func (s *LocalStore) RetryCleanup(ctx context.Context, recoverKey func(context.Context, string, string) error) error {
	dir := filepath.Join(s.root, "temporary")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var failure error
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		encoded, ok := strings.CutPrefix(entry.Name(), cleanupPrefix)
		if !ok || !entry.Type().IsRegular() {
			continue
		}
		data, err := base64.RawURLEncoding.DecodeString(encoded)
		owner, key, ok := strings.Cut(string(data), "\n")
		if err != nil || !ok || uuid.Validate(owner) != nil || !keyPattern.MatchString(key) {
			failure = errors.New("invalid asset recovery marker")
			continue
		}
		if err := recoverKey(ctx, owner, key); err != nil {
			failure = err
			continue
		}
		if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil && !os.IsNotExist(err) {
			failure = err
		}
	}
	return failure
}
