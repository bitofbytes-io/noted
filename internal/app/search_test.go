package app

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
)

// The web app's fold reads the same vectors (web/src/app/core/search.spec.ts).
func TestFoldSearchVectors(t *testing.T) {
	data, err := os.ReadFile("../../testdata/search-fold-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []struct{ Input, Folded, Terms, Indexed string }
	if err := json.Unmarshal(data, &vectors); err != nil {
		t.Fatal(err)
	}
	if len(vectors) == 0 {
		t.Fatal("no fold vectors")
	}
	for _, vector := range vectors {
		if got := foldSearch(vector.Input); got != vector.Folded {
			t.Errorf("foldSearch(%q) = %q, want %q", vector.Input, got, vector.Folded)
		}
		if got := strings.Join(searchTerms(vector.Input), " "); got != vector.Terms {
			t.Errorf("searchTerms(%q) = %q, want %q", vector.Input, got, vector.Terms)
		}
		if got := searchIndex(vector.Input); got != vector.Indexed {
			t.Errorf("searchIndex(%q) = %q, want %q", vector.Input, got, vector.Indexed)
		}
	}
}

func TestSearchTerms(t *testing.T) {
	for query, want := range map[string][]string{
		"chopin nocturne": {"chopin", "nocturne"},
		"  Dvořák  ":      {"dvorak"},
		"Op.28/4":         {"op28", "4"},
		"op 28 no":        {"op28", "no"},
		"op 28 no 4":      {"op28", "no4"},
		"%":               {},
		"":                {},
	} {
		if got := searchTerms(query); !slices.Equal(got, want) {
			t.Errorf("searchTerms(%q) = %q, want %q", query, got, want)
		}
	}
}

func TestLikeEscape(t *testing.T) {
	for value, want := range map[string]string{
		"100%":   `100\%`,
		"a_b":    `a\_b`,
		`a\b`:    `a\\b`,
		`%_\`:    `\%\_\\`,
		"chopin": "chopin",
	} {
		if got := likeEscape(value); got != want {
			t.Errorf("likeEscape(%q) = %q, want %q", value, got, want)
		}
	}
}

func TestSearchTextCoversTitleComposerAliasesAndNotes(t *testing.T) {
	input, err := validatePiece(PieceInput{
		Title: " Piano Sonata No. 14 ", Composer: "Ludwig van Beethoven",
		Aliases: "  Moonlight Sonata ", Notes: "Adagio sostenuto first",
	})
	if err != nil {
		t.Fatal(err)
	}
	if input.Aliases != "Moonlight Sonata" {
		t.Fatalf("aliases not trimmed: %q", input.Aliases)
	}
	want := "piano sonata no 14 ludwig van beethoven moonlight sonata adagio sostenuto first no14"
	if got := searchText(input); got != want {
		t.Fatalf("searchText = %q, want %q", got, want)
	}
}

func TestMusicalMetadataValidation(t *testing.T) {
	input, err := validatePiece(PieceInput{Title: "Etude", Opus: " Op. 10 ", MusicKey: " C♯ minor "})
	if err != nil || input.Opus != "Op. 10" || input.MusicKey != "C♯ minor" {
		t.Fatalf("metadata %+v: %v", input, err)
	}
	for _, input := range []PieceInput{{Title: "Etude", Opus: strings.Repeat("a", 101)}, {Title: "Etude", MusicKey: strings.Repeat("♯", 34)}} {
		if _, err := validatePiece(input); err == nil {
			t.Fatal("accepted oversized metadata")
		}
	}
}
