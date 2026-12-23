package app_test

import (
	"errors"
	"testing"

	"github.com/bitofbytes-io/noted/internal/app"
)

func TestIntegrationOwnerCoverChanges(t *testing.T) {
	ctx, pool, s := librarySetup(t)
	owner := developmentUser(t, ctx, pool).ID
	other := developmentUser(t, ctx, pool).ID
	piece, err := s.CreatePiece(ctx, owner, app.PieceInput{Title: "Suite", Opus: "Op. 3"})
	if err != nil {
		t.Fatal(err)
	}
	foreign, err := s.CreatePiece(ctx, other, app.PieceInput{Title: "Suite"})
	if err != nil {
		t.Fatal(err)
	}
	check := func(want *app.Appearance) {
		t.Helper()
		rows, err := s.ListPieceSummaries(ctx, owner, app.ListOptions{Sort: app.SortTitle})
		if err != nil || len(rows) != 1 || rows[0].Opus != "Op. 3" {
			t.Fatalf("unexpected summary: %+v %v", rows, err)
		}
		got := rows[0].Appearance
		if (got == nil) != (want == nil) || got != nil && *got != *want {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	}
	check(nil)
	design := &app.Appearance{Cloth: "peacock", Motif: "lake", Layout: "classic", Foil: "champagne", Scene: "moon"}
	change := app.AppearanceChange{PieceID: piece.ID, After: design}
	if err := s.SaveAppearances(ctx, owner, []app.AppearanceChange{change, {PieceID: foreign.ID, After: design}}); !errors.Is(err, app.ErrAppearanceChanged) {
		t.Fatal(err)
	}
	check(nil)
	if err := s.SaveAppearances(ctx, owner, []app.AppearanceChange{change}); err != nil {
		t.Fatal(err)
	}
	check(design)
	if err := s.SaveAppearances(ctx, owner, []app.AppearanceChange{change}); !errors.Is(err, app.ErrAppearanceChanged) {
		t.Fatal(err)
	}
	if err := s.SaveAppearances(ctx, owner, []app.AppearanceChange{{PieceID: piece.ID, Before: design}}); err != nil {
		t.Fatal(err)
	}
	check(nil)
	for _, changes := range [][]app.AppearanceChange{nil, {change, change}, {{PieceID: piece.ID, After: &app.Appearance{Scene: "unknown"}}}} {
		if err := s.SaveAppearances(ctx, owner, changes); err == nil {
			t.Fatal("accepted invalid change")
		}
	}
}
