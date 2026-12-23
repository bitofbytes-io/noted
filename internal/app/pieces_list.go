package app

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

const pieceColumns = `
	p.id, p.title, p.composer, p.favorite, p.status, p.source_url, p.listening_url, p.notes,
	p.aliases, p.opus, p.music_key, p.created_at, p.updated_at,
	f.original_filename, f.size_bytes, f.checksum_sha256, f.page_count, f.uploaded_at,
	r.updated_at`

// The reader saves its state on every checkpoint, so r.updated_at is when the
// piece was last played.
const pieceTables = `
	pieces p
	LEFT JOIN piece_pdfs f ON f.piece_id=p.id
	LEFT JOIN reader_states r ON r.piece_id=p.id`

const summaryColumns = `p.id, p.title, p.composer, p.aliases, p.favorite, p.status, p.listening_url,
	f.page_count, r.updated_at, p.created_at, p.search_text, p.appearance, p.opus, p.music_key, r.last_page,
 (SELECT count(*) FROM piece_practices WHERE piece_id=p.id),
 ARRAY(SELECT to_char(practiced_on,'YYYY-MM-DD') FROM piece_practices
       WHERE piece_id=p.id AND practiced_on >= (now() AT TIME ZONE 'UTC')::date-189
       ORDER BY practiced_on DESC)`

func scanSummary(row pgx.CollectableRow) (PieceSummary, error) {
	var p PieceSummary
	var pages *int
	err := row.Scan(&p.ID, &p.Title, &p.Composer, &p.Aliases, &p.Favorite, &p.Status,
		&p.ListeningURL, &pages, &p.LastPlayedAt, &p.CreatedAt, &p.SearchText, &p.Appearance, &p.Opus, &p.MusicKey, &p.LastPage, &p.PracticeCount, &p.PracticeDays)
	if pages != nil {
		p.PDF = &SummaryPDF{PageCount: *pages, ContentURL: "/api/pieces/" + p.ID + "/pdf"}
	}
	return p, err
}

const titleOrder = `lower(p.title), lower(p.composer), p.id`

// pieceOrders are the library's sorts. Composer starts in title order and is
// then sorted by surname, which SQL cannot pick out reliably. Fresh leaves
// pieces without a PDF, which cannot be played, until last.
var pieceOrders = map[string]string{
	SortTitle:    titleOrder,
	SortComposer: titleOrder,
	SortRecent:   `r.updated_at DESC NULLS LAST, ` + titleOrder,
	SortAdded:    `p.created_at DESC, ` + titleOrder,
	SortFresh:    `f.piece_id IS NULL, r.updated_at ASC NULLS FIRST, ` + titleOrder,
}

// ListPieces lists the user's pieces that match the options, in their sort.
func (s *Service) ListPieces(ctx context.Context, userID string, options ListOptions) ([]Piece, error) {
	return listPieces(ctx, s, userID, options, pieceColumns,
		func(row pgx.CollectableRow) (Piece, error) { return scanPiece(row) },
		func(p Piece) string { return p.Composer },
		func(p Piece) string {
			return searchText(PieceInput{
				Title: p.Title, Composer: p.Composer, Aliases: p.Aliases,
				Notes: p.Notes, Opus: p.Opus, MusicKey: p.MusicKey,
			})
		})
}

// ListPieceSummaries lists the same pieces as ListPieces, as summaries.
func (s *Service) ListPieceSummaries(
	ctx context.Context,
	userID string,
	options ListOptions,
) ([]PieceSummary, error) {
	return listPieces(ctx, s, userID, options, summaryColumns, scanSummary,
		func(p PieceSummary) string { return p.Composer },
		func(p PieceSummary) string { return p.SearchText })
}

// Both response shapes share filtering and ordering. Grouping by the number
// of partial terms preserves ties and tokenizes each matching row just once.
func listPieces[T any](ctx context.Context, s *Service, userID string, options ListOptions,
	columns string, scan pgx.RowToFunc[T], composerOf, indexOf func(T) string) ([]T, error) {
	terms := searchTerms(options.Query)
	where, order, args, err := listClauses(userID, options, terms)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT `+columns+` FROM `+pieceTables+`
		WHERE `+where+` ORDER BY `+order, args...)
	if err != nil {
		return nil, err
	}
	pieces, err := pgx.CollectRows(rows, scan)
	if err != nil {
		return nil, err
	}
	if options.Sort == SortComposer {
		sortByComposer(pieces, composerOf)
	}
	if len(terms) > 0 && len(pieces) > 1 {
		groups := make([][]T, len(terms)+1)
		for _, p := range pieces {
			rank := exactTermRank(indexOf(p), terms)
			groups[rank] = append(groups[rank], p)
		}
		pieces = pieces[:0]
		for _, group := range groups {
			pieces = append(pieces, group...)
		}
	}
	return pieces, nil
}

// listClauses are the WHERE and ORDER BY of the user's pieces that match the
// options, and their arguments.
func listClauses(userID string, options ListOptions, terms []string) (string, string, []any, error) {
	order, ok := pieceOrders[options.Sort]
	if !ok {
		return "", "", nil, invalid("sort must be title, composer, recent, added or fresh")
	}
	args := []any{userID}
	clauses := []string{"p.user_id=$1"}
	// Each word may match anywhere, so "chopin nocturne" finds the Chopin
	// nocturnes, "dvorak" finds Dvořák and "op28/4" finds Op. 28 No. 4.
	for _, token := range terms {
		column, pattern := searchPattern(token)
		args = append(args, pattern)
		clauses = append(clauses, fmt.Sprintf(column+` LIKE $%d ESCAPE '\'`, len(args)))
	}
	if options.Favorite != nil {
		args = append(args, *options.Favorite)
		clauses = append(clauses, fmt.Sprintf("p.favorite = $%d", len(args)))
	}
	if options.Statuses != nil {
		args = append(args, options.Statuses)
		clauses = append(clauses, fmt.Sprintf("p.status = ANY($%d)", len(args)))
	}
	return strings.Join(clauses, " AND "), order, args, nil
}

// ContinueWithinDays is how recently a piece must have been played for the
// library to offer it under Continue.
const ContinueWithinDays = 14

// ContinuePiece is the user's most recently played piece with a PDF, from the
// whole library whatever its status, if it was played in the last
// ContinueWithinDays days; nil otherwise.
func (s *Service) ContinuePiece(ctx context.Context, userID string) (*Piece, error) {
	piece, err := scanPiece(s.pool.QueryRow(ctx, `
		SELECT `+pieceColumns+`
		FROM `+pieceTables+`
		WHERE p.user_id=$1 AND f.piece_id IS NOT NULL
			AND r.updated_at >= now() - make_interval(days => $2)
		ORDER BY r.updated_at DESC, `+titleOrder+`
		LIMIT 1`, userID, ContinueWithinDays))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &piece, nil
}
