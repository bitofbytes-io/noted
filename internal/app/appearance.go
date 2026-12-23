package app

import (
	"context"
	"errors"
	"slices"

	"github.com/google/uuid"
)

// Appearance contains only keys into the bundled artwork catalogue.
type Appearance struct {
	Cloth  string `json:"cloth"`
	Motif  string `json:"motif"`
	Layout string `json:"layout"`
	Foil   string `json:"foil"`
	Scene  string `json:"scene"`
}

func (a Appearance) valid() bool {
	return slices.Contains([]string{"peacock", "claret", "terra", "pine", "midnight", "amethyst", "chestnut", "slate"}, a.Cloth) &&
		slices.Contains([]string{"lake", "colonnade", "window", "wildflowers", "orbit", "waltz", "crescent", "ribbons", "sunburst", "daisies", "hills", "rosette", "valley", "panorama"}, a.Motif) &&
		slices.Contains([]string{"classic", "cameo", "folio"}, a.Layout) &&
		slices.Contains([]string{"champagne", "pewter", "rose"}, a.Foil) &&
		slices.Contains([]string{"moon", "paris", "satie", "bach", "storm"}, a.Scene)
}

type AppearanceChange struct {
	PieceID string      `json:"pieceId"`
	Before  *Appearance `json:"before"`
	After   *Appearance `json:"after"`
}

var ErrAppearanceChanged = errors.New("the library changed, reload before editing covers")

// SaveAppearances applies one edit, shuffle or undo atomically. Comparing the
// previous design prevents a stale tab overwriting another device's changes.
// Leave updated_at alone: a cover change must not invalidate a preparation draft.
func (s *Service) SaveAppearances(ctx context.Context, owner string, changes []AppearanceChange) error {
	if len(changes) == 0 {
		return invalid("choose at least one piece")
	}
	seen := make(map[string]bool, len(changes))
	for _, c := range changes {
		id, err := uuid.Parse(c.PieceID)
		if err != nil || id.String() != c.PieceID || seen[c.PieceID] || (c.Before == nil && c.After == nil) ||
			(c.After != nil && !c.After.valid()) || (c.Before != nil && !c.Before.valid()) {
			return invalid("invalid cover change")
		}
		seen[c.PieceID] = true
	}
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort cleanup, including already-committed transactions.
	tag, err := tx.Exec(ctx, `
		UPDATE pieces AS p SET appearance = c."after"
		FROM jsonb_to_recordset($2::jsonb) AS c("pieceId" uuid, "before" jsonb, "after" jsonb)
		WHERE p.user_id=$1 AND p.id=c."pieceId"
			AND p.appearance IS NOT DISTINCT FROM c."before"`, owner, changes)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != int64(len(changes)) {
		return ErrAppearanceChanged
	}
	return tx.Commit(ctx)
}
