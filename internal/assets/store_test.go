package assets

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestLocalStoreUsesOpaqueKeysAndRejectsTraversal(t *testing.T) {
	store, err := NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	object, err := store.Save(context.Background(), strings.NewReader("%PDF-fixture"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(object.Key, "fixture") || object.Size != 12 {
		t.Fatalf("unexpected object: %#v", object)
	}
	if _, err := store.Open(context.Background(), "../../etc/passwd"); err == nil {
		t.Fatal("expected traversal key to be rejected")
	}
	checkContents := func(key string) {
		t.Helper()
		reader, err := store.Open(context.Background(), key)
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := reader.Close(); err != nil {
				t.Error(err)
			}
		}()
		body, err := io.ReadAll(reader)
		if err != nil {
			t.Fatal(err)
		}
		if string(body) != "%PDF-fixture" {
			t.Fatalf("unexpected stored body %q", body)
		}
	}
	checkContents(object.Key)
	// Older scores have the same opaque identifier with a .pdf extension.
	legacy := strings.TrimSuffix(object.Key, ".bin") + ".pdf"
	src, err := store.path(object.Key)
	if err != nil {
		t.Fatal(err)
	}
	dst, err := store.path(legacy)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(src, dst); err != nil {
		t.Fatal(err)
	}
	checkContents(legacy)
}

func TestLocalStoreCheckFailsWhenObjectsDirectoryIsGone(t *testing.T) {
	root := t.TempDir()
	store, err := NewLocalStore(root)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Check(context.Background()); err != nil {
		t.Fatalf("check on a fresh store: %v", err)
	}
	// An unmounted volume leaves only the empty mount point behind.
	if err := os.RemoveAll(filepath.Join(root, "objects")); err != nil {
		t.Fatal(err)
	}
	if err := store.Check(context.Background()); err == nil {
		t.Fatal("expected check to fail without the objects directory")
	}
}

func TestLocalStoreCheckSharesOneStatWhileTheMountHangs(t *testing.T) {
	store, err := NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	release := make(chan struct{})
	var calls atomic.Int32
	store.stat = func(name string) (os.FileInfo, error) {
		calls.Add(1)
		<-release
		return os.Stat(name)
	}
	for range 3 {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
		err := store.Check(ctx)
		cancel()
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("check against a hung mount = %v, want deadline exceeded", err)
		}
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("stat calls while hung = %d, want 1", got)
	}
	close(release)
	if err := store.Check(context.Background()); err != nil {
		t.Fatalf("check after the mount recovers: %v", err)
	}
}

func TestRecoveryMarkersValidateAndCoalesceKeys(t *testing.T) {
	store, err := NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	owner := uuid.NewString()
	id := uuid.NewString()
	key := id[:2] + "/" + id + ".bin"
	if store.DeferCleanup("bad owner", key) == nil || store.DeferCleanup(owner, "../score.pdf") == nil {
		t.Fatal("invalid recovery identifiers accepted")
	}
	for range 2 {
		if err := store.DeferCleanup(owner, key); err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	recoverKey := func(_ context.Context, gotOwner, gotKey string) error {
		calls++
		if gotOwner != owner || gotKey != key {
			t.Fatal("recovered a different asset")
		}
		return nil
	}
	cancelled, cancel := context.WithCancel(t.Context())
	cancel()
	if err := store.RetryCleanup(cancelled, recoverKey); !errors.Is(err, context.Canceled) || calls != 0 {
		t.Fatalf("cancelled scan: calls=%d err=%v", calls, err)
	}
	if err := store.RetryCleanup(t.Context(), recoverKey); err != nil || calls != 1 {
		t.Fatalf("duplicate request: calls=%d err=%v", calls, err)
	}
}
