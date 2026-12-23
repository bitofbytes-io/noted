package app

import (
	"regexp"
	"slices"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

var (
	// "(arr. Liszt)" or "[attrib.]" says nothing about whose piece it is.
	composerAsides = regexp.MustCompile(`\([^)]*\)|\[[^\]]*\]`)
	// Of "Rodgers & Hammerstein" or "Lennon/McCartney", the first name files the piece.
	composerJoins = regexp.MustCompile(`(?i)\s+(?:&|and)\s+|\s*[/;+]\s*`)
)

// Name suffixes that come after a surname, compared without their dot.
var composerSuffixes = []string{"jr", "sr", "ii", "iii", "iv"}

// composerSurname is the surname a piece is filed under: the last word of the
// first composer named ("Johann Sebastian Bach", "Ludwig van Beethoven"), or
// what comes before a comma ("Bach, J. S."). Suffixes such as "Jr." and asides
// in brackets are skipped. It is empty when no composer is set. The web app's
// composerSurname is the same function; both are tested against
// testdata/composer-surname-vectors.json.
func composerSurname(composer string) string {
	surname, _ := parseComposerName(composer, false)
	return surname
}

// composerSortKey files the first named composer surname-first without changing
// their display name. A shared filing key is never evidence of shared identity.
func composerSortKey(composer string) string {
	surname, given := parseComposerName(composer, true)
	return foldSearch(surname + " " + strings.Join(given, " "))
}

// The web surname rule trims before splitting. Stored version 1 keys trim
// afterward, so a leading aside followed by " and " leaves an empty first name.
func parseComposerName(composer string, forSortKey bool) (surname string, given []string) {
	name := composerAsides.ReplaceAllString(composer, " ")
	if !forSortKey {
		name = strings.TrimSpace(name)
	}
	name = composerJoins.Split(name, 2)[0]
	if forSortKey {
		name = strings.TrimSpace(name)
	}
	if head, tail, found := strings.Cut(name, ","); found && !isComposerSuffix(tail) {
		// "Bach, Johann Sebastian". Only the surname rule falls back to
		// the last word when the part before the comma is empty.
		if words := strings.Fields(head); len(words) > 0 || forSortKey {
			return strings.Join(words, " "), strings.Fields(tail)
		}
	} else if found {
		// "Harry Connick, Jr."
		name = head
	}
	words := strings.Fields(name)
	for len(words) > 1 && isComposerSuffix(words[len(words)-1]) {
		words = words[:len(words)-1]
	}
	if len(words) == 0 {
		return "", nil
	}
	last := len(words) - 1
	return strings.Trim(words[last], ".,"), words[:last]
}

func isComposerSuffix(word string) bool {
	return slices.Contains(composerSuffixes, strings.ToLower(strings.Trim(word, " .,")))
}

// sortByComposer orders pieces by composer surname, then the composer's full
// name (so C. P. E. Bach and J. S. Bach stay apart), keeping the existing
// order within one composer. Case and accents are ignored, so Dvořák files
// with D. Pieces without a composer go last. The web app's composerOrder in
// web/src/app/features/library/library.utils.ts is the same order.
func sortByComposer[T any](pieces []T, composerOf func(T) string) {
	collator := collate.New(language.Und, collate.Loose)
	slices.SortStableFunc(pieces, func(a, b T) int {
		aComposer, bComposer := composerOf(a), composerOf(b)
		aSurname, bSurname := composerSurname(aComposer), composerSurname(bComposer)
		if (aSurname == "") != (bSurname == "") {
			if aSurname == "" {
				return 1
			}
			return -1
		}
		if order := collator.CompareString(aSurname, bSurname); order != 0 {
			return order
		}
		return collator.CompareString(strings.TrimSpace(aComposer), strings.TrimSpace(bComposer))
	})
}
