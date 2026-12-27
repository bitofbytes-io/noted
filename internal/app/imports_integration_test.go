package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"testing"
	"time"

	"github.com/bitofbytes-io/noted/internal/assets"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestIntegrationImports(t *testing.T) {
	ctx, pool := IntegrationPool(t, 20*time.Second, 1)
	s := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	other := integrationOwner(t, ctx, pool)
	pdf := ExercisePDF(t)
	newDraft := func(input CreateImport) ImportDraft {
		t.Helper()
		d, err := s.CreateImport(ctx, owner, input)
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	uploadPDF := func(d ImportDraft, filename string) ImportDraft {
		t.Helper()
		d, err := s.UploadImportSource(ctx, owner, d.ID, filename, d.Revision, bytes.NewReader(pdf))
		if err != nil {
			t.Fatal(err)
		}
		return d
	}

	empty := newDraft(CreateImport{})
	if err := s.CancelImport(ctx, other, empty.ID, empty.Revision); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign cancel: %v", err)
	}
	if err := s.CancelImport(ctx, owner, empty.ID, empty.Revision); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetImport(ctx, owner, empty.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("empty draft remained: %v", err)
	}
	search := newDraft(CreateImport{})
	updated, err := s.UpdateImport(ctx, owner, search.ID, UpdateImport{Revision: search.Revision, Manifest: search.Manifest, IMSLPQuery: "a search"})
	if err != nil {
		t.Fatal(err)
	}
	for _, rev := range []int64{search.Revision, updated.Revision} {
		if err := s.CancelImport(ctx, owner, search.ID, rev); !errors.Is(err, ErrConflict) {
			t.Fatalf("cancel with work: %v", err)
		}
	}
	if got, err := s.GetImport(ctx, owner, search.ID); err != nil || got.IMSLPQuery != "a search" {
		t.Fatalf("lost query: %v", err)
	}
	if err := s.DeleteImport(ctx, owner, search.ID); err != nil {
		t.Fatal(err)
	}

	d := newDraft(CreateImport{})
	autoTitle, autoComposer := "Prelude", "Example, Ada"
	d.Metadata.Title, d.Metadata.Composer = autoTitle, autoComposer
	d.IMSLPAutoFill = IMSLPAutoFill{Title: &autoTitle, Composer: &autoComposer}
	if _, err := s.UpdateImport(ctx, owner, d.ID, UpdateImport{
		Revision: d.Revision, Metadata: PieceInput{Title: "Different", Composer: autoComposer},
		IMSLPAutoFill: d.IMSLPAutoFill, Manifest: d.Manifest,
	}); err == nil {
		t.Fatal("stale IMSLP title ownership was accepted")
	}
	d, err = s.UpdateImport(ctx, owner, d.ID, UpdateImport{
		Revision: d.Revision, Metadata: d.Metadata, IMSLPAutoFill: d.IMSLPAutoFill, Manifest: d.Manifest,
	})
	if err != nil || d.IMSLPAutoFill.Title == nil || *d.IMSLPAutoFill.Title != autoTitle {
		t.Fatalf("draft autofill was not persisted: %+v %v", d.IMSLPAutoFill, err)
	}
	manualDraft := newDraft(CreateImport{})
	manualDraft.Metadata.Title = "My printed edition"
	manualDraft.IMSLPAutoFill = IMSLPAutoFill{TitleEdited: true, ComposerEdited: true}
	manualDraft, err = s.UpdateImport(ctx, owner, manualDraft.ID, UpdateImport{
		Revision: manualDraft.Revision, Metadata: manualDraft.Metadata,
		IMSLPAutoFill: manualDraft.IMSLPAutoFill, Manifest: manualDraft.Manifest,
	})
	if err != nil || !manualDraft.IMSLPAutoFill.TitleEdited || !manualDraft.IMSLPAutoFill.ComposerEdited {
		t.Fatalf("manual metadata ownership was not persisted: %+v %v", manualDraft.IMSLPAutoFill, err)
	}
	if err = s.DeleteImport(ctx, owner, manualDraft.ID); err != nil {
		t.Fatal(err)
	}
	emptyTitleDraft := newDraft(CreateImport{})
	emptyTitle := ""
	emptyTitleDraft.Metadata.SourceURL = "https://imslp.org/wiki/(Composer,_Name)"
	emptyTitleDraft.IMSLPAutoFill.Title = &emptyTitle
	emptyTitleDraft, err = s.UpdateImport(ctx, owner, emptyTitleDraft.ID, UpdateImport{
		Revision: emptyTitleDraft.Revision, Metadata: emptyTitleDraft.Metadata,
		IMSLPAutoFill: emptyTitleDraft.IMSLPAutoFill, Manifest: emptyTitleDraft.Manifest,
	})
	if err != nil {
		t.Fatal(err)
	}
	emptyTitleDraft = uploadPDF(emptyTitleDraft, "from-book.pdf")
	if emptyTitleDraft.Metadata.Title != "from-book" || emptyTitleDraft.IMSLPAutoFill.Title == nil ||
		*emptyTitleDraft.IMSLPAutoFill.Title != "from-book" {
		t.Fatalf("filename fallback lost title ownership: %+v", emptyTitleDraft)
	}
	selectedTitle := "Nocturne"
	emptyTitleDraft.Metadata.Title = selectedTitle
	emptyTitleDraft.Metadata.SourceURL = "https://imslp.org/wiki/Nocturne_(Sample,_Bea)"
	emptyTitleDraft.IMSLPAutoFill.Title = &selectedTitle
	if _, err = s.UpdateImport(ctx, owner, emptyTitleDraft.ID, UpdateImport{
		Revision: emptyTitleDraft.Revision, Metadata: emptyTitleDraft.Metadata,
		IMSLPAutoFill: emptyTitleDraft.IMSLPAutoFill, Manifest: emptyTitleDraft.Manifest,
	}); err != nil {
		t.Fatalf("subsequent selected work could not replace filename title: %v", err)
	}
	if err = s.DeleteImport(ctx, owner, emptyTitleDraft.ID); err != nil {
		t.Fatal(err)
	}
	filenameDraft := uploadPDF(newDraft(CreateImport{}), "my-book.pdf")
	if filenameDraft.Metadata.Title != "my-book" || filenameDraft.IMSLPAutoFill.Title == nil ||
		*filenameDraft.IMSLPAutoFill.Title != "my-book" {
		t.Fatalf("filename fallback did not acquire title ownership: %+v", filenameDraft)
	}
	// Unencodable typed input must fail before changing the saved draft.
	invalidManifest := filenameDraft.Manifest
	invalidManifest.Pages = append([]PageEdit(nil), invalidManifest.Pages...)
	invalidManifest.Pages[0].Scale = math.NaN()
	if _, err := s.UpdateImport(ctx, owner, filenameDraft.ID, UpdateImport{
		Revision: filenameDraft.Revision, Metadata: filenameDraft.Metadata,
		IMSLPAutoFill: filenameDraft.IMSLPAutoFill, Manifest: invalidManifest,
	}); err == nil {
		t.Fatal("unencodable manifest was accepted")
	}
	retainedDraft, err := s.GetImport(ctx, owner, filenameDraft.ID)
	if err != nil || retainedDraft.Revision != filenameDraft.Revision || len(retainedDraft.Manifest.Pages) != len(filenameDraft.Manifest.Pages) || math.IsNaN(retainedDraft.Manifest.Pages[0].Scale) {
		t.Fatalf("encoding failure changed draft: %+v %v", retainedDraft, err)
	}
	filenameDraft.Metadata.Title = selectedTitle
	filenameDraft.Metadata.SourceURL = "https://imslp.org/wiki/Nocturne_(Sample,_Bea)"
	filenameDraft.IMSLPAutoFill.Title = &selectedTitle
	if _, err = s.UpdateImport(ctx, owner, filenameDraft.ID, UpdateImport{
		Revision: filenameDraft.Revision, Metadata: filenameDraft.Metadata,
		IMSLPAutoFill: filenameDraft.IMSLPAutoFill, Manifest: filenameDraft.Manifest,
	}); err != nil {
		t.Fatalf("selected work could not replace filename title: %v", err)
	}
	if err = s.DeleteImport(ctx, owner, filenameDraft.ID); err != nil {
		t.Fatal(err)
	}
	manualBlankDraft := newDraft(CreateImport{})
	manualBlankDraft.IMSLPAutoFill.TitleEdited = true
	manualBlankDraft, err = s.UpdateImport(ctx, owner, manualBlankDraft.ID, UpdateImport{
		Revision: manualBlankDraft.Revision, Metadata: manualBlankDraft.Metadata,
		IMSLPAutoFill: manualBlankDraft.IMSLPAutoFill, Manifest: manualBlankDraft.Manifest,
	})
	if err != nil {
		t.Fatal(err)
	}
	manualBlankDraft = uploadPDF(manualBlankDraft, "do-not-fill.pdf")
	if manualBlankDraft.Metadata.Title != "" || manualBlankDraft.IMSLPAutoFill.Title != nil {
		t.Fatalf("manual blank title was overwritten by filename: %+v", manualBlankDraft)
	}
	if err = s.DeleteImport(ctx, owner, manualBlankDraft.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.GetImport(ctx, other, d.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign draft: %v", err)
	}
	d = uploadPDF(d, "score.pdf")
	if err := s.CancelImport(ctx, owner, d.ID, d.Revision); !errors.Is(err, ErrConflict) {
		t.Fatalf("cancel with file: %v", err)
	}
	if listed, err := s.ListImports(ctx, owner); err != nil || len(listed) != 1 || listed[0].SourceKinds[d.Sources[0].ID] != "application/pdf" {
		t.Fatalf("draft source kind missing: %v", err)
	}
	if d.IMSLPAutoFill.Composer == nil || *d.IMSLPAutoFill.Composer != autoComposer {
		t.Fatalf("upload lost draft autofill: %+v", d.IMSLPAutoFill)
	}
	if len(d.Manifest.Pages) != 2 || d.Sources[0].PageCount != 2 {
		t.Fatalf("actual count %+v", d)
	}
	if _, _, err = s.ImportSource(ctx, other, d.ID, d.Sources[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign source: %v", err)
	}
	if _, err = s.UpdateImport(ctx, other, d.ID, UpdateImport{Revision: d.Revision, Manifest: d.Manifest}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign patch: %v", err)
	}
	if _, err = s.UploadImportSource(ctx, other, d.ID, "score.pdf", d.Revision, bytes.NewReader(pdf)); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign upload: %v", err)
	}
	if _, err = s.FinalizeImport(ctx, other, d.ID, d.Revision, bytes.NewReader(pdf)); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign finalize: %v", err)
	}
	if err = s.DeleteImport(ctx, other, d.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign delete: %v", err)
	}
	if _, err = s.UpdateImport(ctx, owner, d.ID, UpdateImport{Revision: d.Revision - 1, Manifest: d.Manifest}); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale patch: %v", err)
	}
	piece, err := s.FinalizeImport(ctx, owner, d.ID, d.Revision, bytes.NewReader(pdf))
	if err != nil {
		t.Fatal(err)
	}
	if piece.Title != autoTitle || piece.Composer != autoComposer {
		t.Fatalf("final piece metadata changed: %+v", piece)
	}
	retry, err := s.FinalizeImport(ctx, owner, d.ID, d.Revision, bytes.NewReader(nil))
	if err != nil || retry.ID != piece.ID {
		t.Fatalf("finalize retry: %v %+v", err, retry)
	}
	actual := readPiecePDF(t, ctx, s, owner, piece.ID)
	if !bytes.Equal(actual, pdf) {
		t.Fatal("no-op changed PDF bytes")
	}
	state := ReaderState{PDFChecksumSHA256: piece.PDF.ChecksumSHA256, Mode: "scroll", LastPage: 2, Zoom: 1.5, ScrollPosition: 10, ScrollSpeed: 8, ScrollPaused: true}
	if _, err = s.PutReaderState(ctx, owner, piece.ID, state); err != nil {
		t.Fatal(err)
	}
	first := newDraft(CreateImport{PieceID: piece.ID})
	second := newDraft(CreateImport{PieceID: piece.ID})
	if _, err = s.FinalizeImport(ctx, owner, first.ID, first.Revision, bytes.NewReader(pdf)); err != nil {
		t.Fatal(err)
	}
	if _, err = s.FinalizeImport(ctx, owner, second.ID, second.Revision, bytes.NewReader(pdf)); !errors.Is(err, ErrPieceChanged) {
		t.Fatalf("stale piece publish: %v", err)
	}
	// Metadata edited elsewhere (favorite, title) must not block a draft, and the
	// draft publishes only the metadata it changed.
	metadataDraft := newDraft(CreateImport{PieceID: piece.ID})
	// Aliases are set from the library only, like the status.
	withAliases := metadataDraft.Metadata
	withAliases.Aliases = "Draft alias"
	if _, err = s.UpdateImport(ctx, owner, metadataDraft.ID, UpdateImport{
		Revision: metadataDraft.Revision, Metadata: withAliases,
		IMSLPAutoFill: metadataDraft.IMSLPAutoFill, Manifest: metadataDraft.Manifest,
	}); err == nil {
		t.Fatal("expected a draft setting aliases to fail")
	}
	metadataDraft.Metadata.Composer = "Draft composer"
	metadataDraft, err = s.UpdateImport(ctx, owner, metadataDraft.ID, UpdateImport{
		Revision: metadataDraft.Revision, Metadata: metadataDraft.Metadata,
		IMSLPAutoFill: metadataDraft.IMSLPAutoFill, Manifest: metadataDraft.Manifest,
	})
	if err != nil {
		t.Fatal(err)
	}
	title, favorite, aliases := "Concurrent title", true, "Concurrent alias"
	opus, musicKey := "Op. 10", "C♯ minor"
	if _, err = s.UpdatePiece(ctx, owner, piece.ID, PiecePatch{Title: &title, Favorite: &favorite, Aliases: &aliases, Opus: &opus, MusicKey: &musicKey}); err != nil {
		t.Fatal(err)
	}
	current, err := s.FinalizeImport(ctx, owner, metadataDraft.ID, metadataDraft.Revision, bytes.NewReader(pdf))
	if err != nil {
		t.Fatalf("metadata-only change blocked finalize: %v", err)
	}
	if current.Title != title || !current.Favorite || current.Composer != "Draft composer" || current.Aliases != aliases || current.Opus != opus || current.MusicKey != musicKey {
		t.Fatalf("finalize did not merge metadata: %+v", current)
	}
	// Finalizing refreshes the search text with the merged metadata.
	var stored string
	if err = pool.QueryRow(ctx, `SELECT search_text FROM pieces WHERE id=$1`, piece.ID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if want := searchIndex(title, "Draft composer", aliases, current.Notes, opus, musicKey); stored != want {
		t.Fatalf("search text after finalize = %q, want %q", stored, want)
	}
	retained, err := s.GetReaderState(ctx, owner, piece.ID)
	if err != nil || retained.LastPage != 2 || retained.Zoom != 1.5 {
		t.Fatalf("no-op reader state %+v %v", retained, err)
	}
	if err = s.DeleteImport(ctx, owner, second.ID); err != nil {
		t.Fatal(err)
	}
	expired := uploadPDF(newDraft(CreateImport{}), "score.pdf")
	key := expired.Sources[0].StorageKey
	_, err = pool.Exec(ctx, `UPDATE import_drafts SET updated_at=now()-interval '8 days' WHERE id=$1`, expired.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.CleanupImports(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = s.GetImport(ctx, owner, expired.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expired draft: %v", err)
	}
	if r, err := s.store.Open(ctx, key); err == nil {
		if err := r.Close(); err != nil {
			t.Error(err)
		}
		t.Fatal("expired source not removed")
	}
	// Failed writes must release the sole pool connection before queueing files.
	for _, finalize := range []bool{false, true} {
		failedDraft := newDraft(CreateImport{})
		if finalize {
			failedDraft = uploadPDF(failedDraft, "failure.pdf")
		}
		operationCtx, cancel := context.WithCancel(ctx)
		interruptedStore := &cancelAfterSaveStore{Store: s.store, cancel: cancel}
		interrupted := NewService(pool, interruptedStore)
		done := make(chan error, 1)
		go func() {
			if finalize {
				_, err := interrupted.FinalizeImport(operationCtx, owner, failedDraft.ID, failedDraft.Revision, bytes.NewReader(pdf))
				done <- err
			} else {
				_, err := interrupted.UploadImportSource(operationCtx, owner, failedDraft.ID, "failure.pdf", failedDraft.Revision, bytes.NewReader(pdf))
				done <- err
			}
		}()
		select {
		case err := <-done:
			if err == nil {
				t.Fatal("expected interrupted write")
			}
		case <-time.After(3 * time.Second):
			t.Fatal("write cleanup blocked on the sole pool connection")
		}
		var queued bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM asset_deletion_queue WHERE storage_key=$1)`, interruptedStore.key).Scan(&queued); err != nil || !queued {
			t.Fatalf("failed write not queued: %v %v", queued, err)
		}
		cancel()
		if err := s.DeleteImport(ctx, owner, failedDraft.ID); err != nil {
			t.Fatal(err)
		}
	}
	retryDraft := uploadPDF(newDraft(CreateImport{}), "retry.pdf")
	retryKey := retryDraft.Sources[0].StorageKey
	if err = s.DeleteImport(ctx, owner, retryDraft.ID); err != nil {
		t.Fatal(err)
	}
	var beforeRetry time.Time
	if err := pool.QueryRow(ctx, "SELECT now()").Scan(&beforeRetry); err != nil {
		t.Fatal(err)
	}
	unreliable := NewService(pool, &failingDeleteStore{Store: s.store, failures: 100})
	if err = unreliable.CleanupImports(ctx); err != nil {
		t.Fatal(err)
	}
	var attempts int
	var requeued time.Time
	if err = pool.QueryRow(ctx, `SELECT attempts, queued_at FROM asset_deletion_queue WHERE storage_key=$1`, retryKey).Scan(&attempts, &requeued); err != nil || attempts < 1 || requeued.Before(beforeRetry) {
		t.Fatalf("durable retry missing %d %v", attempts, err)
	}
	if err = s.CleanupImports(ctx); err != nil {
		t.Fatal(err)
	}
	if r, err := s.store.Open(ctx, retryKey); err == nil {
		if err := r.Close(); err != nil {
			t.Error(err)
		}
		t.Fatal("retried delete still present")
	}
	if err = s.DeletePiece(ctx, owner, piece.ID); err != nil {
		t.Fatal(err)
	}
	if err = s.CleanupImports(ctx); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM import_assets WHERE user_id=$1`, owner).Scan(&count); err != nil || count != 0 {
		t.Fatalf("orphan assets: %d %v", count, err)
	}
}
func TestImportValidation(t *testing.T) {
	pdf := ExercisePDF(t)
	mime, count, _, _, err := ValidateImportBytes(pdf)
	if err != nil || mime != "application/pdf" || count != 2 {
		t.Fatalf("parser: %s %d %v", mime, count, err)
	}
	for _, data := range [][]byte{[]byte("%PDF-fake"), []byte("hello"), pdf[:100]} {
		if _, _, _, _, err = ValidateImportBytes(data); err == nil {
			t.Fatal("malformed source accepted")
		}
	}
	malformed, err := os.ReadFile("../../testdata/fixtures/noted-ccitt-exercise.pdf")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, _, err = ValidateImportBytes(malformed); err == nil {
		t.Fatal("truncated CCITT strips accepted")
	}
	for _, link := range []string{"http://imslp.org/wiki/x", "https://imslp.org.evil.test/wiki/x", "https://user@imslp.org/wiki/x", "https://imslp.org:443/wiki/x"} {
		if ValidateIMSLP(link) == nil {
			t.Fatal("invalid IMSLP URL accepted")
		}
	}
}

type cancelAfterSaveStore struct {
	assets.Store
	cancel context.CancelFunc
	key    string
}

func (s *cancelAfterSaveStore) Save(ctx context.Context, r io.Reader) (assets.Object, error) {
	o, e := s.Store.Save(ctx, r)
	if e == nil {
		s.key = o.Key
		s.cancel()
	}
	return o, e
}

// Freeze finalize while it owns the per-user lock, then start a metadata patch.
// The patch must read the newly finalized values only after that lock is released.
func TestIntegrationPiecePatchWaitsForFinalize(t *testing.T) {
	ctx, pool := IntegrationPool(t, 15*time.Second, 0)
	s := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	piece, err := s.CreatePiece(ctx, owner, PieceInput{Title: "Before finalize"})
	if err != nil {
		t.Fatal(err)
	}
	d, err := s.CreateImport(ctx, owner, CreateImport{PieceID: piece.ID})
	if err != nil {
		t.Fatal(err)
	}
	pdf := ExercisePDF(t)
	d, err = s.UploadImportSource(ctx, owner, d.ID, "score.pdf", d.Revision, bytes.NewReader(pdf))
	if err != nil {
		t.Fatal(err)
	}
	d.Metadata.Title = "Finalized title"
	d.Metadata.Composer = "Finalized composer"
	d, err = s.UpdateImport(ctx, owner, d.ID, UpdateImport{Revision: d.Revision, Metadata: d.Metadata, Manifest: d.Manifest})
	if err != nil {
		t.Fatal(err)
	}
	block := &blockedImportSave{Store: s.store, entered: make(chan struct{}), release: make(chan struct{})}
	defer func() {
		select {
		case <-block.release:
		default:
			close(block.release)
		}
	}()
	finalDone := make(chan error, 1)
	go func() {
		_, err := NewService(pool, block).FinalizeImport(ctx, owner, d.ID, d.Revision, bytes.NewReader(pdf))
		finalDone <- err
	}()
	select {
	case <-block.entered:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	patchDone := make(chan error, 1)
	go func() {
		favorite := true
		_, err := s.UpdatePiece(ctx, owner, piece.ID, PiecePatch{Favorite: &favorite})
		patchDone <- err
	}()
	// Observe the blocked SQL operation, rather than relying on a sleep race.
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		var waiting bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND (query LIKE '%pg_advisory_xact_lock%' OR query LIKE '%UPDATE pieces SET title%'))`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		select {
		case err := <-patchDone:
			t.Fatalf("operation ended before the writer released its lock: %v", err)
		case <-ticker.C:
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	close(block.release)
	if err = <-finalDone; err != nil {
		t.Fatal(err)
	}
	if err = <-patchDone; err != nil {
		t.Fatal(err)
	}
	current, err := s.GetPiece(ctx, owner, piece.ID)
	if err != nil || current.Title != "Finalized title" || current.Composer != "Finalized composer" || !current.Favorite {
		t.Fatalf("overlapping patch lost metadata: %+v %v", current, err)
	}
}

type blockedImportSave struct {
	assets.Store
	entered, release chan struct{}
}

func (s *blockedImportSave) Save(ctx context.Context, r io.Reader) (assets.Object, error) {
	close(s.entered)
	select {
	case <-s.release:
		return s.Store.Save(ctx, r)
	case <-ctx.Done():
		return assets.Object{}, ctx.Err()
	}
}

// An existing score longer than the preparation limit must be refused rather
// than opened as a truncated draft that an unchanged save would publish.
func TestIntegrationPreparationPageLimit(t *testing.T) {
	ctx, pool := IntegrationPool(t, 15*time.Second, 0)
	s := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	upload := func(pages int) (Piece, []byte) {
		t.Helper()
		piece, err := s.CreatePiece(ctx, owner, PieceInput{Title: fmt.Sprintf("%d pages", pages)})
		if err != nil {
			t.Fatal(err)
		}
		data := blankPDF(pages)
		storeLegacyPDF(t, ctx, s, piece.ID, "score.pdf", data)
		return piece, data
	}

	long, _ := upload(MaxPreparedPages + 1)
	if _, err := s.CreateImport(ctx, owner, CreateImport{PieceID: long.ID}); !errors.Is(err, ErrTooManyPages) {
		t.Fatalf("%d-page preparation: %v", MaxPreparedPages+1, err)
	}
	var drafts int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM import_drafts WHERE user_id=$1`, owner).Scan(&drafts); err != nil || drafts != 0 {
		t.Fatalf("refused preparation left drafts: %d %v", drafts, err)
	}

	full, data := upload(MaxPreparedPages)
	d, err := s.CreateImport(ctx, owner, CreateImport{PieceID: full.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Manifest.Pages) != MaxPreparedPages || len(d.InitialManifest.Pages) != MaxPreparedPages {
		t.Fatalf("draft pages %d, initial %d", len(d.Manifest.Pages), len(d.InitialManifest.Pages))
	}
	// The browser rebuilds an equivalent PDF; unchanged preparation keeps the original bytes.
	piece, err := s.FinalizeImport(ctx, owner, d.ID, d.Revision, bytes.NewReader(blankPDF(MaxPreparedPages)))
	if err != nil {
		t.Fatal(err)
	}
	actual := readPiecePDF(t, ctx, s, owner, piece.ID)
	if piece.PDF.PageCount != MaxPreparedPages || !bytes.Equal(actual, data) {
		t.Fatalf("unchanged preparation replaced the PDF: %d pages", piece.PDF.PageCount)
	}
}

func blankPDF(pages int) []byte {
	objects := []string{"<< /Type /Catalog /Pages 2 0 R >>", ""}
	kids := ""
	for n := 0; n < pages; n++ {
		kids += fmt.Sprintf("%d 0 R ", n+3)
		objects = append(objects, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>")
	}
	objects[1] = fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", kids, pages)
	var pdf bytes.Buffer
	pdf.WriteString("%PDF-1.4\n")
	offsets := []int{}
	for i, object := range objects {
		offsets = append(offsets, pdf.Len())
		fmt.Fprintf(&pdf, "%d 0 obj\n%s\nendobj\n", i+1, object)
	}
	xref := pdf.Len()
	fmt.Fprintf(&pdf, "xref\n0 %d\n0000000000 65535 f \n", len(objects)+1)
	for _, offset := range offsets {
		fmt.Fprintf(&pdf, "%010d 00000 n \n", offset)
	}
	fmt.Fprintf(&pdf, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xref)
	return pdf.Bytes()
}

// Drafts created before baseMetadata was recorded must not overwrite metadata
// edited elsewhere, now that metadata edits no longer change content_revision.
func TestIntegrationLegacyDraftKeepsNewerMetadata(t *testing.T) {
	ctx, pool := IntegrationPool(t, 15*time.Second, 0)
	s := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	data := blankPDF(2)
	piece, err := s.CreatePiece(ctx, owner, PieceInput{Title: "Legacy"})
	if err != nil {
		t.Fatal(err)
	}
	storeLegacyPDF(t, ctx, s, piece.ID, "score.pdf", data)
	legacyDraft := func() ImportDraft {
		t.Helper()
		d, err := s.CreateImport(ctx, owner, CreateImport{PieceID: piece.ID})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = pool.Exec(ctx, `UPDATE import_drafts SET metadata=metadata-'baseMetadata' WHERE id=$1`, d.ID); err != nil {
			t.Fatal(err)
		}
		if d, err = s.GetImport(ctx, owner, d.ID); err != nil || d.BaseMetadata != nil {
			t.Fatalf("legacy draft still has a base: %+v %v", d.BaseMetadata, err)
		}
		return d
	}

	stale := legacyDraft()
	favorite := true
	if _, err = s.UpdatePiece(ctx, owner, piece.ID, PiecePatch{Favorite: &favorite}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.FinalizeImport(ctx, owner, stale.ID, stale.Revision, bytes.NewReader(data)); !errors.Is(err, ErrPieceChanged) {
		t.Fatalf("legacy draft with stale metadata: %v", err)
	}
	current, err := s.GetPiece(ctx, owner, piece.ID)
	if err != nil || !current.Favorite {
		t.Fatalf("newer metadata overwritten: %+v %v", current, err)
	}
	if kept, err := s.GetImport(ctx, owner, stale.ID); err != nil || kept.Finalized {
		t.Fatalf("legacy draft not retained: %+v %v", kept, err)
	}

	unchanged := legacyDraft()
	if _, err = s.FinalizeImport(ctx, owner, unchanged.ID, unchanged.Revision, bytes.NewReader(data)); err != nil {
		t.Fatalf("legacy draft with current metadata: %v", err)
	}
}

// Run a second editor exactly after the writer releases its lock, before any
// post-commit query. Only the first writer's connection has this tracer.
type afterCommit func()

func (f afterCommit) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	return ctx
}

func (f afterCommit) TraceQueryEnd(_ context.Context, _ *pgx.Conn, q pgx.TraceQueryEndData) {
	if q.CommandTag.String() == "COMMIT" {
		f()
	}
}

func TestIntegrationDraftReplyKeepsOwnRevision(t *testing.T) {
	ctx, pool := IntegrationPool(t, 10*time.Second, 0)
	owner := integrationOwner(t, ctx, pool)
	other := IntegrationService(t, pool)
	d, err := other.CreateImport(ctx, owner, CreateImport{})
	if err != nil {
		t.Fatal(err)
	}
	input := UpdateImport{Revision: d.Revision, Metadata: PieceInput{Title: "First"}, Manifest: d.Manifest}
	cfg := pool.Config()
	var second ImportDraft
	var secondErr error
	cfg.ConnConfig.Tracer = afterCommit(func() {
		next := input
		next.Revision++
		next.Metadata.Notes = "second editor"
		second, secondErr = other.UpdateImport(ctx, owner, d.ID, next)
	})
	writer, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Close()
	first, err := IntegrationService(t, writer).UpdateImport(ctx, owner, d.ID, input)
	if err != nil || secondErr != nil || second.Revision != d.Revision+2 {
		t.Fatalf("concurrent writes: %v, %v, final revision %d", err, secondErr, second.Revision)
	}
	if first.Revision != d.Revision+1 || first.Metadata.Notes != "" {
		t.Fatalf("first reply adopted another edit: revision %d, notes %q", first.Revision, first.Metadata.Notes)
	}
	input.Revision = first.Revision
	if _, err := other.UpdateImport(ctx, owner, d.ID, input); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale write should conflict, got %v", err)
	}
}

type delayedMarkerStore struct {
	assets.Store
	release chan struct{}
}

func (s delayedMarkerStore) DeferCleanup(owner, key string) error {
	<-s.release
	return s.Store.DeferCleanup(owner, key)
}

// Both outcomes of a lost COMMIT acknowledgement must survive a restart.
// A live file stays readable and a rolled-back write is eventually deleted.
func TestIntegrationRecoverUncertainWrites(t *testing.T) {
	ctx, pool := IntegrationPool(t, 10*time.Second, 3)
	owner := integrationOwner(t, ctx, pool)
	root := t.TempDir()
	restart := func() *Service {
		store, err := assets.NewLocalStore(root)
		if err != nil {
			t.Fatal(err)
		}
		return NewService(pool, store)
	}
	s := restart()
	piece, err := s.CreatePiece(ctx, owner, PieceInput{Title: "Committing"})
	if err != nil {
		t.Fatal(err)
	}
	pdf := ExercisePDF(t)
	save := func() assets.Object {
		obj, err := s.store.Save(ctx, bytes.NewReader(pdf))
		if err != nil {
			t.Fatal(err)
		}
		return obj
	}
	live, orphan := save(), save()
	writer, err := s.ownerTx(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Rollback(ctx) //nolint:errcheck // Release on assertion failure.
	if _, err = writer.Exec(ctx, `
		INSERT INTO piece_pdfs(piece_id,storage_key,original_filename,size_bytes,checksum_sha256,page_count)
		VALUES($1,$2,'score.pdf',$3,$4,2)`, piece.ID, live.Key, live.Size, live.Checksum); err != nil {
		t.Fatal(err)
	}

	// Simulate a lost acknowledgement while the lock is still held, then a
	// second recovery that cannot even acquire a database connection.
	s.recoverWrite(ctx, owner, live.Key)
	expired, cancel := context.WithCancel(ctx)
	cancel()
	// A stalled mount must not keep an expired request open. The marker
	// still needs to be written when the mount comes back.
	delayed := delayedMarkerStore{s.store, make(chan struct{})}
	interrupted := NewService(pool, delayed)
	returned := make(chan struct{})
	go func() {
		interrupted.recoverWrite(expired, owner, orphan.Key)
		close(returned)
	}()
	select {
	case <-returned:
		drainCtx, stop := context.WithTimeout(ctx, 20*time.Millisecond)
		err := interrupted.WaitForAssetRecovery(drainCtx)
		stop()
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("shutdown ignored blocked marker or deadline: %v", err)
		}
	case <-time.After(time.Second):
		close(delayed.release)
		t.Fatal("recovery waited for a stalled marker write")
	}
	close(delayed.release)
	if err := interrupted.WaitForAssetRecovery(ctx); err != nil {
		t.Fatal(err)
	}
	s = restart()
	if err := s.CleanupImports(ctx); err == nil {
		t.Fatal("expected a deferred retry while the writer holds the lock")
	}
	if err := writer.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := s.CleanupImports(ctx); err != nil {
		t.Fatal(err)
	}
	var queued bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM asset_deletion_queue WHERE storage_key=$1)`, live.Key).Scan(&queued); err != nil || queued {
		t.Fatalf("committed PDF queued for deletion: %v %v", queued, err)
	}
	if !bytes.Equal(readPiecePDF(t, ctx, s, owner, piece.ID), pdf) {
		t.Fatal("committed PDF changed")
	}
	if file, err := s.store.Open(ctx, orphan.Key); !errors.Is(err, os.ErrNotExist) {
		if file != nil {
			if err := file.Close(); err != nil {
				t.Error(err)
			}
		}
		t.Fatalf("unreferenced file survived retry: %v", err)
	}
	if err := s.store.RetryCleanup(ctx, func(context.Context, string, string) error { return errors.New("marker was not cleared") }); err != nil {
		t.Fatal(err)
	}
}

func TestIntegrationLongPDFIntake(t *testing.T) {
	ctx, pool := IntegrationPool(t, 30*time.Second, 0)
	s := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	for _, count := range []int{10, 11, 14, 60, 200, 201} {
		data := blankPDF(count)
		sent, err := s.ShortcutImport(ctx, owner, "book.pdf", bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		d, err := s.GetImport(ctx, owner, sent.DraftID)
		if err != nil {
			t.Fatal(err)
		}
		if d.Sources[0].PageCount != count || len(d.Manifest.Pages) != min(count, 200) {
			t.Fatalf("%d pages in source, got %d pages in draft", count, len(d.Manifest.Pages))
		}
		if count > 200 {
			continue
		}
		piece, err := s.FinalizeImport(ctx, owner, d.ID, d.Revision, bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(readPiecePDF(t, ctx, s, owner, piece.ID), data) {
			t.Fatalf("%d pages changed", count)
		}
		edit, err := s.CreateImport(ctx, owner, CreateImport{PieceID: piece.ID})
		if err != nil || len(edit.Manifest.Pages) != count {
			t.Fatalf("open %d-page score for editing: %v", count, err)
		}
		replacement := blankPDF(14)
		edit, err = s.UploadImportSource(ctx, owner, edit.ID, "replacement.pdf", edit.Revision, bytes.NewReader(replacement))
		if err != nil {
			t.Fatal(err)
		}
		source := edit.Sources[len(edit.Sources)-1]
		pages := make([]PageEdit, 14)
		for n := range pages {
			pages[n] = PageEdit{ID: fmt.Sprintf("d10a2d43-bde2-4249-b645-%012d", n), SourceID: source.ID, Page: n}
		}
		edit, err = s.UpdateImport(ctx, owner, edit.ID, UpdateImport{Revision: edit.Revision, Metadata: edit.Metadata, Manifest: EditManifest{Version: 1, Pages: pages}})
		if err != nil {
			t.Fatal(err)
		}
		saved, err := s.FinalizeImport(ctx, owner, edit.ID, edit.Revision, bytes.NewReader(replacement))
		if err != nil || saved.ID != piece.ID || !bytes.Equal(readPiecePDF(t, ctx, s, owner, piece.ID), replacement) {
			t.Fatalf("replace %d-page score: %v", count, err)
		}
	}
}

func TestIntegrationPhotoPageLimit(t *testing.T) {
	ctx, pool := IntegrationPool(t, 30*time.Second, 0)
	s := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	data, err := os.ReadFile("../../testdata/fixtures/noted-photo-exif-6.jpg")
	if err != nil {
		t.Fatal(err)
	}
	d, err := s.CreateImport(ctx, owner, CreateImport{})
	if err != nil {
		t.Fatal(err)
	}
	for n := 1; n <= 11; n++ {
		d, err = s.UploadImportSource(ctx, owner, d.ID, "photo.jpg", d.Revision, bytes.NewReader(data))
		if err != nil || len(d.Manifest.Pages) != min(10, n) {
			t.Fatalf("photo %d: %v, %d pages", n, err, len(d.Manifest.Pages))
		}
	}
	d, err = s.UploadImportSource(ctx, owner, d.ID, "score.pdf", d.Revision, bytes.NewReader(blankPDF(60)))
	if err != nil || len(d.Manifest.Pages) != 70 {
		t.Fatalf("add PDF after photos: %v, %d pages", err, len(d.Manifest.Pages))
	}
}

func TestIntegrationLibraryAfterPDFReplacement(t *testing.T) {
	ctx, s, owner, other := exportIntegrationSetup(t)
	pdf := ExercisePDF(t)
	p, err := s.CreatePiece(ctx, owner, PieceInput{Title: "Exercise"})
	if err != nil {
		t.Fatal(err)
	}
	id := p.ID
	if _, err := s.CreateImport(ctx, other, CreateImport{PieceID: id}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another owner could prepare this piece: %v", err)
	}
	// Attach and then replace a PDF on the same piece.
	for i := 0; i < 2; i++ {
		d, err := s.CreateImport(ctx, owner, CreateImport{PieceID: id})
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			d, err = s.UploadImportSource(ctx, owner, d.ID, "exercise.pdf", d.Revision, bytes.NewReader(pdf))
			if err != nil {
				t.Fatal(err)
			}
		} else {
			d.Manifest.Pages[0].Rotation = 90
			d, err = s.UpdateImport(ctx, owner, d.ID, UpdateImport{Revision: d.Revision, Metadata: d.Metadata, Manifest: d.Manifest})
			if err != nil {
				t.Fatal(err)
			}
		}
		if _, err = s.FinalizeImport(ctx, owner, d.ID, d.Revision, bytes.NewReader(pdf)); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := s.ListPieceSummaries(ctx, owner, ListOptions{Sort: SortTitle})
	if err != nil || len(rows) != 1 || rows[0].ID != id || rows[0].PDF == nil || rows[0].LastPlayedAt != nil {
		t.Fatalf("unexpected summary after replacement: %+v %v", rows, err)
	}
	if _, err = s.GetPiece(ctx, other, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign piece after replacement: %v", err)
	}
}
