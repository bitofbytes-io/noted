package app_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/bitofbytes-io/noted/internal/app"
	"github.com/bitofbytes-io/noted/internal/assets"
	"github.com/bitofbytes-io/noted/internal/auth"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestIntegrationLibrarySearch(t *testing.T) {
	databaseURL := os.Getenv("NOTED_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOTED_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	store, err := assets.NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	service := app.NewService(pool, store)
	authService := auth.NewService(pool, nil, time.Hour)
	owner, err := authService.EnsureDevelopmentUser(ctx, "search-owner@example.test")
	if err != nil {
		t.Fatal(err)
	}
	other, err := authService.EnsureDevelopmentUser(ctx, "search-other@example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = ANY($1::uuid[])`, []string{owner.ID, other.ID}); err != nil {
			t.Error(err)
		}
	}()

	create := func(userID string, input app.PieceInput) app.Piece {
		t.Helper()
		piece, err := service.CreatePiece(ctx, userID, input)
		if err != nil {
			t.Fatal(err)
		}
		return piece
	}
	create(owner.ID, app.PieceInput{Title: "Humoresque Op. 101 No. 7", Composer: "Antonín Dvořák"})
	create(owner.ID, app.PieceInput{Title: "Pavane, Op. 50", Composer: "Gabriel Fauré"})
	create(owner.ID, app.PieceInput{Title: "Nocturne in C♯ minor", Composer: "Frédéric Chopin"})
	create(owner.ID, app.PieceInput{Title: "Prelude Op.28/4", Composer: "Frédéric Chopin"})
	sonata := create(owner.ID, app.PieceInput{Title: "Piano Sonata No. 14", Composer: "Ludwig van Beethoven"})
	create(owner.ID, app.PieceInput{Title: "100% Ragtime", Composer: "Scott Joplin", Notes: "Swing the eighths"})
	create(owner.ID, app.PieceInput{Title: "Prelude and Fugue in C, BWV 846", Composer: "J. S. Bach"})
	create(owner.ID, app.PieceInput{Title: "Sonata facile KV545", Composer: "Mozart"})
	create(owner.ID, app.PieceInput{Title: "Fantaisie-Impromptu", Composer: "Chopin", Aliases: "cis-Moll, Op. 66"})
	// Another user's matching piece never shows.
	create(other.ID, app.PieceInput{Title: "Nocturne Op. 9 No. 2", Composer: "Frédéric Chopin", Aliases: "Moonlight Sonata"})

	titles := func(query string) []string {
		t.Helper()
		pieces, err := service.ListPieces(ctx, owner.ID, app.ListOptions{Query: query, Sort: app.SortTitle})
		if err != nil {
			t.Fatal(err)
		}
		names := []string{}
		for _, piece := range pieces {
			names = append(names, piece.Title)
		}
		return names
	}
	for _, test := range []struct {
		query string
		want  []string
	}{
		// Accents fold away on either side.
		{"dvorak", []string{"Humoresque Op. 101 No. 7"}},
		{"DVOŘÁK", []string{"Humoresque Op. 101 No. 7"}},
		{"faure", []string{"Pavane, Op. 50"}},
		// Every word must match, in any field and any order.
		{"chopin nocturne", []string{"Nocturne in C♯ minor"}},
		{"nocturne chopin", []string{"Nocturne in C♯ minor"}},
		{"chopin waltz", []string{}},
		{"op 28/4", []string{"Prelude Op.28/4"}},
		// Catalogue numbers and keys match however either side wrote them.
		{"op28 no4", []string{"Prelude Op.28/4"}},
		{"opus 28, no. 4", []string{"Prelude Op.28/4"}},
		{"op 101 7", []string{"Humoresque Op. 101 No. 7"}},
		{"bwv846", []string{"Prelude and Fugue in C, BWV 846"}},
		{"k. 545", []string{"Sonata facile KV545"}},
		{"k545", []string{"Sonata facile KV545"}},
		{"c# minor", []string{"Fantaisie-Impromptu", "Nocturne in C♯ minor"}},
		{"cis-moll", []string{"Fantaisie-Impromptu", "Nocturne in C♯ minor"}},
		{"moll", []string{"Fantaisie-Impromptu"}},
		// Notes are searched too.
		{"eighths", []string{"100% Ragtime"}},
		// LIKE wildcards are literal: % and _ are punctuation, so they split
		// words rather than match any text.
		{"100%", []string{"100% Ragtime"}},
		{"ragtime%joplin", []string{"100% Ragtime"}},
		{"op_50", []string{"Pavane, Op. 50"}},
		{"sonata", []string{"Piano Sonata No. 14", "Sonata facile KV545"}},
	} {
		if got := titles(test.query); !slices.Equal(got, test.want) {
			t.Fatalf("q=%q: got %v, want %v", test.query, got, test.want)
		}
	}
	// Punctuation alone is no search.
	if got := titles("%"); len(got) != 9 {
		t.Fatalf("q=%%: got %v, want every piece", got)
	}

	// Aliases are searchable once set, and an edit refreshes the search text.
	if got := titles("moonlight"); len(got) != 0 {
		t.Fatalf("moonlight before the alias: %v", got)
	}
	aliases := "  Moonlight Sonata "
	updated, err := service.UpdatePiece(ctx, owner.ID, sonata.ID, app.PiecePatch{Aliases: &aliases})
	if err != nil || updated.Aliases != "Moonlight Sonata" {
		t.Fatalf("aliases = %q, error = %v", updated.Aliases, err)
	}
	if got := titles("moonlight beethoven"); !slices.Equal(got, []string{"Piano Sonata No. 14"}) {
		t.Fatalf("moonlight beethoven: %v", got)
	}
	title := "Sonata quasi una fantasia"
	if _, err := service.UpdatePiece(ctx, owner.ID, sonata.ID, app.PiecePatch{Title: &title}); err != nil {
		t.Fatal(err)
	}
	if got := titles("fantasia moonlight"); !slices.Equal(got, []string{title}) {
		t.Fatalf("after a title edit: %v", got)
	}
	if got := titles("piano sonata 14"); len(got) != 0 {
		t.Fatalf("old title still matches: %v", got)
	}

	// The startup refold rewrites stale search text once per fold version.
	if _, err := pool.Exec(ctx, `UPDATE pieces SET search_text='' WHERE id=$1`, sonata.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE search_index_state SET fold_version=0`); err != nil {
		t.Fatal(err)
	}
	if refolded, err := service.RefoldSearchText(ctx); err != nil || refolded == 0 {
		t.Fatalf("refolded %d, error = %v", refolded, err)
	}
	if got := titles("moonlight"); !slices.Equal(got, []string{title}) {
		t.Fatalf("after refold: %v", got)
	}
	if refolded, err := service.RefoldSearchText(ctx); err != nil || refolded != 0 {
		t.Fatalf("second refold = %d, error = %v", refolded, err)
	}
}

// However a catalogue number or key is typed, a search finds the piece however
// its fields were typed. The shared vectors are also read by the web app's
// search spec (web/src/app/core/search.spec.ts).
func TestIntegrationLibrarySearchSpellings(t *testing.T) {
	databaseURL := os.Getenv("NOTED_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("NOTED_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	store, err := assets.NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	service := app.NewService(pool, store)
	authService := auth.NewService(pool, nil, time.Hour)
	owner, err := authService.EnsureDevelopmentUser(ctx, fmt.Sprintf("search-spellings-%s@example.test", uuid.NewString()))
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, owner.ID); err != nil {
			t.Error(err)
		}
	}()

	// The owner holds one piece at a time, so a query finds just it or nothing.
	// search reports how many pieces came back and whether one was the piece.
	search := func(fields []string, query string) (found bool, total int) {
		t.Helper()
		var input app.PieceInput
		for i, target := range []*string{&input.Title, &input.Composer, &input.Aliases, &input.Notes, &input.Opus, &input.MusicKey} {
			if i < len(fields) {
				*target = fields[i]
			}
		}
		piece, err := service.CreatePiece(ctx, owner.ID, input)
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := service.DeletePiece(ctx, owner.ID, piece.ID); err != nil {
				t.Error(err)
			}
		}()
		pieces, err := service.ListPieces(ctx, owner.ID, app.ListOptions{Query: query, Sort: app.SortTitle})
		if err != nil {
			t.Fatal(err)
		}
		for _, p := range pieces {
			found = found || p.ID == piece.ID
		}
		return found, len(pieces)
	}
	finds := func(fields []string, query string) bool {
		t.Helper()
		found, total := search(fields, query)
		return found && total == 1
	}

	for _, group := range [][]string{
		{"Prelude Op. 28 No. 4", "op 28 no 4", "op28/4", "Op.28 Nr.4", "opus 28 4", "op28 no4"},
		{"Prelude Op.28/4", "op 28 no 4", "op28/4", "Op.28 Nr.4", "opus 28 4", "op28 no4"},
		// A year after an opus still matches a digit at a time.
		{"Études, Op. 10 (1833)", "op 10 1", "op 10 18", "op 10 183", "op 10 1833"},
		{"WTC I Prelude BWV 846", "bwv846", "BWV 846", "bwv 846"},
		{"Sonata K. 545", "k545", "KV 545", "kv545", "K.545"},
		{"Sonata Hob. XVI:52", "hob xvi 52", "hobxvi52", "Hob.XVI/52"},
		{"Impromptu D. 899", "d899", "D 899"},
		{"Nocturne in C# minor", "c# minor", "C♯ minor", "c-sharp minor", "cis-moll", "Cis-Moll"},
		{"Nocturne in cis-Moll", "c# minor", "c sharp minor", "cis moll"},
		{"Polonaise in A♭ major", "ab major", "as-dur", "a flat major"},
	} {
		for _, query := range group[1:] {
			if !finds([]string{group[0]}, query) {
				t.Errorf("%q: query %q finds nothing", group[0], query)
			}
		}
	}

	data, err := os.ReadFile("../../testdata/search-match-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []struct {
		Fields  []string
		Query   string
		Matches bool
	}
	if err = json.Unmarshal(data, &vectors); err != nil {
		t.Fatal(err)
	}
	for _, v := range vectors {
		found, total := search(v.Fields, v.Query)
		if v.Matches && (!found || total != 1) {
			t.Errorf("fields %q query %q: found %v among %d pieces, want exactly the piece", v.Fields, v.Query, found, total)
		}
		if !v.Matches && total != 0 {
			t.Errorf("fields %q query %q: got %d pieces, want none", v.Fields, v.Query, total)
		}
	}
}
