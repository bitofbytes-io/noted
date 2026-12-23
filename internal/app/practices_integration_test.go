package app

import (
	"bytes"
	"errors"
	"slices"
	"testing"
	"time"
)

func TestIntegrationPracticeDays(t *testing.T) {
	ctx, s, owner, other := exportIntegrationSetup(t)
	pdf := ExercisePDF(t)
	p, err := s.CreatePiece(ctx, owner, PieceInput{Title: "Exercise"})
	if err != nil {
		t.Fatal(err)
	}
	id := p.ID
	today := time.Now().UTC()
	day := func(delta int) string { return today.AddDate(0, 0, delta).Format(time.DateOnly) }
	for _, record := range []bool{true, false} {
		if _, err := s.SetPractice(ctx, other, id, day(0), record); !errors.Is(err, ErrNotFound) {
			t.Fatal(err)
		}
		for _, bad := range []string{"2026-02-30", "today", day(-2), day(2)} {
			if _, err := s.SetPractice(ctx, owner, id, bad, record); err == nil {
				t.Fatalf("accepted %s", bad)
			}
		}
	}
	for _, tc := range []struct {
		delta           int
		record, created bool
	}{
		{0, true, true}, {0, true, false}, {0, false, false}, {0, false, false}, {0, true, true}, {1, true, true}, {-1, true, true},
	} {
		if created, err := s.SetPractice(ctx, owner, id, day(tc.delta), tc.record); err != nil || created != tc.created {
			t.Fatalf("%+v: %t %v", tc, created, err)
		}
	}
	if after, err := s.GetPiece(ctx, owner, id); err != nil || !after.UpdatedAt.Equal(p.UpdatedAt) || after.LastPlayedAt != nil {
		t.Fatal("practice modified the piece", err)
	}
	if _, err = s.pool.Exec(ctx, `INSERT INTO piece_practices(piece_id,practiced_on) VALUES($1,$2)`, id, today.AddDate(-1, 0, 0)); err != nil {
		t.Fatal(err)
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
	if err != nil || len(rows) != 1 || rows[0].PracticeCount != 4 || !slices.Equal(rows[0].PracticeDays, []string{day(1), day(0), day(-1)}) {
		t.Fatalf("summaries %+v %v", rows, err)
	}
	var buf bytes.Buffer
	if err = s.ExportLibrary(ctx, owner, &buf); err != nil {
		t.Fatal(err)
	}
	files := readExportZIP(t, buf.Bytes())
	for _, name := range []string{"pieces.csv", "library.json"} {
		for _, field := range []string{"practicedOn", today.AddDate(-1, 0, 0).Format(time.DateOnly), day(0)} {
			if !bytes.Contains(files[name], []byte(field)) {
				t.Fatalf("missing %s in %s", field, name)
			}
		}
	}
	if err = s.DeletePiece(ctx, owner, id); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = s.pool.QueryRow(ctx, "SELECT count(*) FROM piece_practices WHERE piece_id=$1", id).Scan(&count); err != nil || count != 0 {
		t.Fatal("orphan practices", err)
	}
}
