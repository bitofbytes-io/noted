package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const draftColumns = `id,piece_id,base_revision,revision,metadata,manifest,initial_manifest,finalized,updated_at`

type draftMetadata struct {
	IMSLPQuery string `json:"imslpQuery,omitempty"`
	PieceInput
	IMSLPAutoFill IMSLPAutoFill `json:"imslpAutoFill"`
	BaseMetadata  *PieceInput   `json:"baseMetadata,omitempty"`
}

func (d ImportDraft) storedMetadata() draftMetadata {
	return draftMetadata{d.IMSLPQuery, d.Metadata, d.IMSLPAutoFill, d.BaseMetadata}
}

func scanDraft(row pgx.Row) (ImportDraft, error) {
	var d ImportDraft
	var meta draftMetadata
	err := row.Scan(&d.ID, &d.PieceID, &d.BaseRevision, &d.Revision, &meta,
		&d.Manifest, &d.InitialManifest, &d.Finalized, &d.UpdatedAt, &d.SourceKinds)
	d.IMSLPQuery = meta.IMSLPQuery
	if errors.Is(err, pgx.ErrNoRows) {
		return d, ErrNotFound
	}
	d.Metadata, d.IMSLPAutoFill, d.BaseMetadata = meta.PieceInput, meta.IMSLPAutoFill, meta.BaseMetadata
	return d, err
}

func validateIMSLPAutoFill(metadata PieceInput, provenance IMSLPAutoFill) error {
	if provenance.Title != nil && (provenance.TitleEdited || len(*provenance.Title) > 300 || *provenance.Title != metadata.Title) {
		return invalid("IMSLP title ownership must match the draft title")
	}
	if provenance.Composer != nil && (provenance.ComposerEdited || len(*provenance.Composer) > 300 || *provenance.Composer != metadata.Composer) {
		return invalid("IMSLP composer ownership must match the draft composer")
	}
	return nil
}

func (s *Service) draftTx(ctx context.Context, tx pgx.Tx, owner, id string) (ImportDraft, error) {
	d, err := scanDraft(tx.QueryRow(ctx, `
		SELECT `+draftColumns+`, NULL::jsonb FROM import_drafts
		WHERE id=$1 AND user_id=$2 AND updated_at>now()-interval '7 days'
		FOR UPDATE`, id, owner))
	if err != nil {
		return d, err
	}
	rows, err := tx.Query(ctx, `
		SELECT a.id,a.original_filename,a.mime_type,a.size_bytes,a.checksum_sha256,
			a.page_count,a.width,a.height,a.created_at,a.storage_key
		FROM import_assets a JOIN draft_sources ds ON ds.asset_id=a.id
		WHERE ds.draft_id=$1 AND a.user_id=$2 ORDER BY a.created_at,a.id`, id, owner)
	if err != nil {
		return d, err
	}
	d.Sources, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (ImportAsset, error) {
		var a ImportAsset
		err := row.Scan(&a.ID, &a.Filename, &a.MIME, &a.Size, &a.Checksum,
			&a.PageCount, &a.Width, &a.Height, &a.CreatedAt, &a.StorageKey)
		return a, err
	})
	d.MaxFileBytes = s.importLimit()
	return d, err
}

func (s *Service) GetImport(ctx context.Context, owner, id string) (ImportDraft, error) {
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return ImportDraft{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort transaction cleanup; keep the operation error and allow already-committed transactions.
	return s.draftTx(ctx, tx, owner, id)
}

func (s *Service) ListImports(ctx context.Context, owner string) ([]ImportDraft, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+draftColumns+`,
    (SELECT jsonb_object_agg(a.id::text,a.mime_type)
     FROM draft_sources ds JOIN import_assets a ON a.id=ds.asset_id
     WHERE ds.draft_id=d.id AND a.user_id=d.user_id)
    FROM import_drafts d WHERE user_id=$1 AND NOT finalized AND updated_at>now()-interval '7 days' ORDER BY updated_at DESC`, owner)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (ImportDraft, error) {
		d, err := scanDraft(row)
		d.MaxFileBytes = s.importLimit()
		return d, err
	})
}

func (s *Service) CreateImport(ctx context.Context, owner string, input CreateImport) (ImportDraft, error) {
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return ImportDraft{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort cleanup after commit or failure.
	d, err := s.createImportTx(ctx, tx, owner, input, nil)
	if err != nil {
		return ImportDraft{}, err
	}
	return d, tx.Commit(ctx)
}

// A shortcut attaches its PDF in the same transaction that creates the draft.
func (s *Service) createImportTx(ctx context.Context, tx pgx.Tx, owner string, input CreateImport, work *IMSLPWork) (ImportDraft, error) {
	if input.SourceURL != "" {
		if err := ValidateIMSLP(input.SourceURL); err != nil {
			return ImportDraft{}, err
		}
	}
	var count int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM import_drafts WHERE user_id=$1 AND NOT finalized AND updated_at>now()-interval '7 days'`, owner).Scan(&count); err != nil {
		return ImportDraft{}, err
	}
	if count >= maxOpenDrafts {
		return ImportDraft{}, ErrDraftLimit
	}
	d := ImportDraft{ID: uuid.NewString(), Manifest: EditManifest{Version: 1, Pages: []PageEdit{}}, Metadata: PieceInput{SourceURL: input.SourceURL}}
	if work != nil && input.PieceID == "" {
		// A value too long to save is left for the user rather than failing the draft.
		if title := work.Title; len(title) <= 300 {
			d.Metadata.Title, d.IMSLPAutoFill.Title = title, &title
		}
		if composer := work.Composer; len(composer) <= 300 {
			d.Metadata.Composer, d.IMSLPAutoFill.Composer = composer, &composer
		}
	}
	var sources []string
	if input.PieceID != "" {
		if _, err := uuid.Parse(input.PieceID); err != nil {
			return d, invalid("piece id must be a UUID")
		}
		d.PieceID = &input.PieceID
		var saved []byte
		err := tx.QueryRow(ctx, `
			SELECT title,composer,favorite,source_url,listening_url,notes,content_revision,preparation_manifest
			FROM pieces WHERE id=$1 AND user_id=$2 FOR UPDATE`, input.PieceID, owner).Scan(
			&d.Metadata.Title, &d.Metadata.Composer, &d.Metadata.Favorite, &d.Metadata.SourceURL,
			&d.Metadata.ListeningURL, &d.Metadata.Notes, &d.BaseRevision, &saved)
		if errors.Is(err, pgx.ErrNoRows) {
			return d, ErrNotFound
		}
		if err != nil {
			return d, err
		}
		base := d.Metadata
		d.BaseMetadata = &base
		if len(saved) > 0 {
			if err = json.Unmarshal(saved, &d.Manifest); err != nil {
				return d, err
			}
			if len(d.Manifest.Pages) > MaxPreparedPages {
				return d, ErrTooManyPages
			}
			for _, p := range d.Manifest.Pages {
				sources = append(sources, p.SourceID)
			}
		} else {
			var a ImportAsset
			err = tx.QueryRow(ctx, `SELECT storage_key,original_filename,size_bytes,checksum_sha256,page_count FROM piece_pdfs WHERE piece_id=$1`, input.PieceID).Scan(&a.StorageKey, &a.Filename, &a.Size, &a.Checksum, &a.PageCount)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return d, err
			}
			if err == nil && a.PageCount > MaxPreparedPages {
				return d, ErrTooManyPages
			}
			if err == nil {
				// Retain the existing opaque object key without copying PDF bytes.
				a.ID = uuid.NewString()
				a.MIME = "application/pdf"
				err = tx.QueryRow(ctx, `INSERT INTO import_assets(id,user_id,storage_key,original_filename,mime_type,size_bytes,checksum_sha256,page_count) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(storage_key) DO UPDATE SET storage_key=excluded.storage_key RETURNING id`, a.ID, owner, a.StorageKey, a.Filename, a.MIME, a.Size, a.Checksum, a.PageCount).Scan(&a.ID)
				if err != nil {
					return d, err
				}
				sources = append(sources, a.ID)
				for n := 0; n < a.PageCount; n++ {
					d.Manifest.Pages = append(d.Manifest.Pages, PageEdit{ID: uuid.NewString(), SourceID: a.ID, Page: n})
				}
			}
		}
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO import_drafts(id,user_id,piece_id,base_revision,metadata,manifest,initial_manifest)
		VALUES($1,$2,$3,$4,$5,$6,$6)`, d.ID, owner, d.PieceID, d.BaseRevision, d.storedMetadata(), d.Manifest)
	if err != nil {
		return d, err
	}
	for _, id := range sources {
		if _, err = tx.Exec(ctx, `INSERT INTO draft_sources VALUES($1,$2) ON CONFLICT DO NOTHING`, d.ID, id); err != nil {
			return d, err
		}
	}
	return s.draftTx(ctx, tx, owner, d.ID)
}

func (s *Service) UpdateImport(ctx context.Context, owner, id string, input UpdateImport) (ImportDraft, error) {
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return ImportDraft{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort transaction cleanup; keep the operation error and allow already-committed transactions.
	d, err := s.draftTx(ctx, tx, owner, id)
	if err != nil {
		return d, err
	}
	if d.Finalized || d.Revision != input.Revision {
		return d, ErrConflict
	}
	if err = validateManifest(input.Manifest, d.Sources, true); err != nil {
		return d, err
	}
	// Empty title allowed in drafts; final save validates all metadata.
	metadata := input.Metadata
	if strings.TrimSpace(metadata.Title) == "" {
		metadata.Title = "Untitled score"
	}
	if _, err = validatePiece(metadata); err != nil {
		return d, err
	}
	// Status is set from the library; finalizing a draft never changes it.
	if metadata.Status != nil {
		return d, invalid("a draft cannot set the piece status")
	}
	if metadata.Opus != "" || metadata.MusicKey != "" {
		return d, invalid("a draft cannot set opus or music key")
	}
	if metadata.Aliases != "" {
		return d, invalid("a draft cannot set the piece aliases")
	}
	if len(input.IMSLPQuery) > 4096 {
		return d, invalid("IMSLP search text is too long")
	}
	d.IMSLPQuery = input.IMSLPQuery
	if err = validateIMSLPAutoFill(input.Metadata, input.IMSLPAutoFill); err != nil {
		return d, err
	}
	d.Metadata, d.Manifest, d.IMSLPAutoFill = input.Metadata, input.Manifest, input.IMSLPAutoFill
	return commitDraft(ctx, tx, d)
}

// Return this write's revision. Reloading after commit could silently adopt a
// concurrent editor's revision and let the next stale PATCH overwrite their work.
func commitDraft(ctx context.Context, tx pgx.Tx, d ImportDraft) (ImportDraft, error) {
	err := tx.QueryRow(ctx, `
		UPDATE import_drafts SET metadata=$2, manifest=$3, revision=revision+1, updated_at=now()
		WHERE id=$1 RETURNING revision, updated_at`,
		d.ID, d.storedMetadata(), d.Manifest).Scan(&d.Revision, &d.UpdatedAt)
	if err != nil {
		return d, err
	}
	return d, tx.Commit(ctx)
}

func (s *Service) DeleteImport(ctx context.Context, owner, id string) error {
	return s.deleteImport(ctx, owner, id, nil)
}

// CancelImport must never discard edits or files added in another tab.
func (s *Service) CancelImport(ctx context.Context, owner, id string, revision int64) error {
	return s.deleteImport(ctx, owner, id, &revision)
}

func (s *Service) deleteImport(ctx context.Context, owner, id string, emptyRevision *int64) error {
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort transaction cleanup; keep the operation error and allow already-committed transactions.
	d, err := s.draftTx(ctx, tx, owner, id)
	if err != nil {
		return err
	}
	if d.Finalized {
		return ErrConflict
	}
	if emptyRevision != nil && (d.Revision != *emptyRevision || d.PieceID != nil ||
		len(d.Sources) > 0 || len(d.Manifest.Pages) > 0 || strings.TrimSpace(d.IMSLPQuery) != "" ||
		d.Metadata != (PieceInput{})) {
		return ErrConflict
	}
	tag, err := tx.Exec(ctx, `DELETE FROM import_drafts WHERE id=$1 AND user_id=$2`, id, owner)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err = collectOrphans(ctx, tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
