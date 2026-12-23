package app

import (
	"context"
	"time"
)

// SetPractice changes only the owner's calendar entry. The result reports a new insert.
func (s *Service) SetPractice(ctx context.Context, owner, id, date string, record bool) (bool, error) {
	day, err := time.Parse(time.DateOnly, date)
	today := time.Now().UTC().Truncate(24 * time.Hour)
	if err != nil || day.Before(today.AddDate(0, 0, -1)) || day.After(today.AddDate(0, 0, 1)) {
		return false, invalid("practice date must be within one day of today")
	}
	const owned = `WITH owned AS (SELECT id FROM pieces WHERE id=$1 AND user_id=$2 FOR KEY SHARE), changed AS (`
	const result = `) SELECT EXISTS(SELECT FROM owned), EXISTS(SELECT FROM changed)`
	mutation := `DELETE FROM piece_practices USING owned WHERE piece_id=owned.id AND practiced_on=$3 RETURNING piece_id`
	if record {
		mutation = `INSERT INTO piece_practices(piece_id,practiced_on) SELECT id,$3 FROM owned ON CONFLICT DO NOTHING RETURNING piece_id`
	}
	var found, changed bool
	if err := s.pool.QueryRow(ctx, owned+mutation+result, id, owner, day).Scan(&found, &changed); err != nil {
		return false, err
	}
	if !found {
		return false, ErrNotFound
	}
	return record && changed, nil
}
