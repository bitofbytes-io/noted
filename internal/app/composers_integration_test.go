package app

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestIntegrationComposers(t *testing.T) {
	ctx, pool := IntegrationPool(t, 40*time.Second, 0)
	service := IntegrationService(t, pool)
	owner := integrationOwner(t, ctx, pool)
	other := integrationOwner(t, ctx, pool)
	create := func(user, name string) Piece {
		t.Helper()
		p, err := service.CreatePiece(ctx, user, PieceInput{Title: "Exercise", Composer: name, Aliases: "Nickname", Notes: "Keep notes", Opus: "Op. 10", MusicKey: "C♯ minor"})
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	first := create(owner, "Frédéric Chopin")
	second := create(owner, "Chopin, Frédéric")
	foreign := create(other, "Chopin, Frédéric")
	create(owner, "C. P. E. Bach")
	create(owner, "J. S. Bach")
	create(owner, "")
	entries, err := service.ListComposers(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	// Equal keys keep distinct spellings in name order. Unknown comes last.
	want := []struct{ name, key, group string }{
		{"C. P. E. Bach", "bach c p e", "bach"},
		{"J. S. Bach", "bach j s", "bach"},
		{"Chopin, Frédéric", "chopin frederic", "chopin"},
		{"Frédéric Chopin", "chopin frederic", "chopin"},
		{"", "", ""},
	}
	if len(entries) != len(want) {
		t.Fatal("distinct spellings", entries)
	}
	for i, w := range want {
		e := entries[i]
		if e.Name != w.name || e.Key != w.key || e.Group != w.group || e.Count != 1 || len(e.Pieces) != 1 {
			t.Fatalf("composer %d: got %+v, want one piece under %+v", i, e, w)
		}
	}

	name := "Chopin"
	if _, err := service.UpdatePiece(ctx, owner, first.ID, PiecePatch{Composer: &name}); err != nil {
		t.Fatal(err)
	}

	input := ComposerMerge{Spellings: []string{"Chopin", "Chopin, Frédéric"}, Target: "Frédéric Chopin"}
	preview, err := service.PreviewComposerMerge(ctx, owner, input)
	if err != nil || preview.Count != 2 {
		t.Fatal("preview", preview, err)
	}
	input.Fingerprint = preview.Fingerprint
	if _, err := service.MergeComposers(ctx, other, input); err == nil {
		t.Fatal("foreign preview authorized merge")
	}
	// Add, rename and delete between preview and confirmation must all conflict.
	extra := create(owner, "Chopin")
	if _, err := service.MergeComposers(ctx, owner, input); !errors.Is(err, ErrComposerChanged) {
		t.Fatal("added match accepted stale preview", err)
	}
	preview, err = service.PreviewComposerMerge(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	input.Fingerprint = preview.Fingerprint
	renamed := "Different"
	if _, err := service.UpdatePiece(ctx, owner, extra.ID, PiecePatch{Composer: &renamed}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.MergeComposers(ctx, owner, input); !errors.Is(err, ErrComposerChanged) {
		t.Fatal("renamed match accepted stale preview", err)
	}
	extra = create(owner, "Chopin")
	preview, err = service.PreviewComposerMerge(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	input.Fingerprint = preview.Fingerprint
	if err := service.DeletePiece(ctx, owner, extra.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.MergeComposers(ctx, owner, input); !errors.Is(err, ErrComposerChanged) {
		t.Fatal("deleted match accepted stale preview", err)
	}
	preview, err = service.PreviewComposerMerge(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	input.Fingerprint = preview.Fingerprint
	// Real PDF and reader state survive the bulk metadata update.
	pdf := ExercisePDF(t)
	saved, err := preparePDF(ctx, service, owner, first.ID, "score.pdf", pdf)
	if err != nil {
		t.Fatal(err)
	}
	state, err := service.GetReaderState(ctx, owner, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Force a later row's update to fail and prove the earlier write rolls back.
	lastID := first.ID
	if second.ID > lastID {
		lastID = second.ID
	}
	if _, err := pool.Exec(ctx, `UPDATE pieces SET title='BOB44 rollback sentinel' WHERE id=$1`, lastID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `CREATE FUNCTION bob44_reject_merge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.title='BOB44 rollback sentinel' AND NEW.composer='Frédéric Chopin' THEN RAISE EXCEPTION 'synthetic merge failure'; END IF; RETURN NEW; END $$;
	 CREATE TRIGGER bob44_reject_merge BEFORE UPDATE ON pieces FOR EACH ROW EXECUTE FUNCTION bob44_reject_merge()`); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(context.Background(), `DROP TRIGGER IF EXISTS bob44_reject_merge ON pieces; DROP FUNCTION IF EXISTS bob44_reject_merge()`); err != nil {
			t.Error(err)
		}
	}()
	if _, err := service.MergeComposers(ctx, owner, input); err == nil {
		t.Fatal("synthetic partial merge succeeded")
	}
	for _, id := range []string{first.ID, second.ID} {
		p, err := service.GetPiece(ctx, owner, id)
		if err != nil || p.Composer == input.Target {
			t.Fatal("failed merge partially changed composer", err)
		}
	}
	if _, err := pool.Exec(ctx, `DROP TRIGGER bob44_reject_merge ON pieces; DROP FUNCTION bob44_reject_merge()`); err != nil {
		t.Fatal(err)
	}
	if _, err := service.MergeComposers(ctx, owner, input); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{first.ID, second.ID} {
		p, err := service.GetPiece(ctx, owner, id)
		if err != nil || p.Composer != input.Target || p.Aliases != "Nickname" || p.Notes != "Keep notes" || p.Opus != "Op. 10" || p.MusicKey != "C♯ minor" {
			t.Fatal("merge changed unrelated metadata", p, err)
		}
	}
	entries, err = service.ListComposers(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 5 {
		t.Fatal("unexpected composer list after merge", entries)
	}
	merged := entries[2]
	if merged.Name != input.Target || merged.Key != "chopin frederic" || merged.Group != "chopin" || merged.Count != 2 || len(merged.Pieces) != 2 {
		t.Fatal("merged composer", merged)
	}
	p, err := service.GetPiece(ctx, owner, first.ID)
	if err != nil || p.PDF.ChecksumSHA256 != saved.PDF.ChecksumSHA256 {
		t.Fatal("merge changed PDF", err)
	}
	nowState, err := service.GetReaderState(ctx, owner, first.ID)
	if err != nil || nowState != state {
		t.Fatal("merge changed reader state", err)
	}
	foreignAfter, err := service.GetPiece(ctx, other, foreign.ID)
	if err != nil || foreignAfter.Composer != "Chopin, Frédéric" {
		t.Fatal("merge touched foreign piece", err)
	}
	summaries, err := service.ListPieceSummaries(ctx, owner, ListOptions{Sort: SortTitle})
	if err != nil {
		t.Fatal(err)
	}
	idx := slices.IndexFunc(summaries, func(p PieceSummary) bool { return p.ID == first.ID })
	if idx == -1 {
		t.Fatalf("merged piece %s missing from summaries", first.ID)
	}
	if !strings.Contains(summaries[idx].SearchText, "frederic chopin") {
		t.Fatal("merge search text stale")
	}
	if _, err := service.MergeComposers(ctx, owner, input); !errors.Is(err, ErrComposerChanged) {
		t.Fatal("replayed stale merge accepted", err)
	}
	for _, bad := range []ComposerMerge{{}, {Spellings: []string{"Chopin"}, Target: " "}, {Spellings: []string{"Chopin"}, Target: strings.Repeat("x", 301)}, {Spellings: []string{"forged"}, Target: "Chopin"}} {
		if _, err := service.PreviewComposerMerge(ctx, owner, bad); err == nil {
			t.Fatal("invalid/foreign spelling accepted", bad)
		}
	}
	// Legacy spellings must remain selectable exactly, without silently selecting
	// a different, trimmed identity or preventing cleanup of the legacy name.
	plain := create(owner, "Mozart")
	legacy := create(owner, "Legacy placeholder")
	if _, err := pool.Exec(ctx, `UPDATE pieces SET composer=$2 WHERE id=$1`, legacy.ID, " Mozart "); err != nil {
		t.Fatal(err)
	}
	legacyInput := ComposerMerge{Spellings: []string{" Mozart "}, Target: "Wolfgang Mozart"}
	legacyPreview, err := service.PreviewComposerMerge(ctx, owner, legacyInput)
	if err != nil || legacyPreview.Count != 1 || legacyPreview.Pieces[0].ID != legacy.ID {
		t.Fatal("legacy exact spelling was not selected", legacyPreview, err)
	}
	legacyInput.Fingerprint = legacyPreview.Fingerprint
	if _, err := service.MergeComposers(ctx, owner, legacyInput); err != nil {
		t.Fatal("legacy spelling merge failed", err)
	}
	for id, want := range map[string]string{plain.ID: "Mozart", legacy.ID: "Wolfgang Mozart"} {
		piece, err := service.GetPiece(ctx, owner, id)
		if err != nil || piece.Composer != want {
			t.Fatal("legacy merge changed wrong identity", piece.Composer, want, err)
		}
	}
}

// Pause after rows have been consumed and the merge set has been selected, while
// its transaction still holds locks. This is test instrumentation, not a DB trigger.
type composerSelectionTraceKey struct{}
type composerSelectionPause struct {
	selected chan uint32
	release  chan struct{}
}

func (p *composerSelectionPause) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	return context.WithValue(ctx, composerSelectionTraceKey{}, strings.Contains(data.SQL, "FOR UPDATE OF p"))
}
func (p *composerSelectionPause) TraceQueryEnd(ctx context.Context, conn *pgx.Conn, data pgx.TraceQueryEndData) {
	if selected, _ := ctx.Value(composerSelectionTraceKey{}).(bool); !selected || data.Err != nil {
		return
	}
	select {
	case p.selected <- conn.PgConn().PID():
	case <-ctx.Done():
		return
	}
	select {
	case <-p.release:
	case <-ctx.Done():
	}
}

func TestIntegrationComposerMergeOldWriter(t *testing.T) {
	ctx, pool := IntegrationPool(t, 30*time.Second, 0)
	owner := integrationOwner(t, ctx, pool)
	other := integrationOwner(t, ctx, pool)
	service := NewService(pool, nil)
	first, err := service.CreatePiece(ctx, owner, PieceInput{Title: "Initial", Composer: "Chopin"})
	if err != nil {
		t.Fatal(err)
	}
	input := ComposerMerge{Spellings: []string{"Chopin"}, Target: "Frédéric Chopin"}
	preview, err := service.PreviewComposerMerge(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	input.Fingerprint = preview.Fingerprint
	// Emulate the old direct INSERT, deliberately taking no advisory lock.
	const oldInsert = `INSERT INTO pieces(id,user_id,title,composer) VALUES($1,$2,'Old replica','Chopin')`
	beforeID := uuid.NewString()
	oldTx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer oldTx.Rollback(ctx) //nolint:errcheck // Best-effort cleanup, including committed transactions.
	if _, err := oldTx.Exec(ctx, oldInsert, beforeID, owner); err != nil {
		t.Fatal(err)
	}
	// An uncommitted old insert holds FK KEY SHARE. A waiting merge respects
	// cancellation and leaves no writes or advisory lock behind.
	waiting, stop := context.WithTimeout(ctx, 50*time.Millisecond)
	_, waitErr := service.MergeComposers(waiting, owner, input)
	stop()
	if !errors.Is(waitErr, context.DeadlineExceeded) {
		t.Fatal("merge did not respect cancellation while waiting for old writer", waitErr)
	}
	if err := oldTx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := service.MergeComposers(ctx, owner, input); !errors.Is(err, ErrComposerChanged) {
		t.Fatal("old insert before merge accepted a stale fingerprint", err)
	}
	preview, err = service.PreviewComposerMerge(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	input.Fingerprint = preview.Fingerprint
	pause := &composerSelectionPause{selected: make(chan uint32, 1), release: make(chan struct{})}
	config := pool.Config()
	config.ConnConfig.Tracer = pause
	mergePool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer mergePool.Close()
	release := sync.OnceFunc(func() { close(pause.release) })
	defer release()
	merged := make(chan error, 1)
	go func() {
		result, err := NewService(mergePool, nil).MergeComposers(ctx, owner, input)
		if err == nil && result.Count != 2 {
			err = errors.New("merge changed the confirmed count")
		}
		merged <- err
	}()
	var mergePID uint32
	select {
	case mergePID = <-pause.selected:
	case err := <-merged:
		t.Fatal("merge ended before selection pause", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	writer, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Release()
	writerPID := writer.Conn().PgConn().PID()
	inserted := make(chan error, 1)
	afterID := uuid.NewString()
	go func() {
		_, err := writer.Exec(ctx, oldInsert, afterID, owner)
		inserted <- err
	}()
	// Observe the actual FK lock wait, rather than infer blocking from a sleep.
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
	for {
		var blocked bool
		if err := pool.QueryRow(ctx, `SELECT $1::integer=ANY(pg_blocking_pids($2::integer))`, mergePID, writerPID).Scan(&blocked); err != nil {
			t.Fatal(err)
		}
		if blocked {
			break
		}
		select {
		case err := <-inserted:
			t.Fatal("old insert bypassed the selected merge set", err)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-ticker.C:
		}
	}
	// The lock is per owner; an unrelated old replica insert still succeeds.
	if _, err := pool.Exec(ctx, oldInsert, uuid.NewString(), other); err != nil {
		t.Fatal("foreign owner insert was blocked", err)
	}
	release()
	for _, done := range []<-chan error{merged, inserted} {
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	for id, want := range map[string]string{first.ID: input.Target, beforeID: input.Target, afterID: "Chopin"} {
		piece, err := service.GetPiece(ctx, owner, id)
		if err != nil || piece.Composer != want {
			t.Fatal("old insert did not serialize after the merge", id, piece.Composer, want, err)
		}
	}
}
