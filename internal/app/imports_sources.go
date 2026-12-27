package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"strings"

	"github.com/bitofbytes-io/noted/internal/assets"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (s *Service) UploadImportSource(ctx context.Context, owner, id, filename string, revision int64, reader io.Reader) (ImportDraft, error) {
	source, err := s.readSource(reader, false)
	if err != nil {
		return ImportDraft{}, err
	}
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return ImportDraft{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort transaction cleanup; keep the operation error and allow already-committed transactions.
	d, err := s.draftTx(ctx, tx, owner, id)
	if err != nil {
		return d, err
	}
	if d.Finalized || d.Revision != revision {
		return d, ErrConflict
	}
	return s.attachSource(ctx, tx, owner, d, filename, source)
}

// validatedSource is a file that already passed ValidateImportBytes.
type validatedSource struct {
	data          []byte
	mime          string
	pages         int
	width, height int
}

func (s *Service) readSource(reader io.Reader, pdfOnly bool) (validatedSource, error) {
	limit := s.importLimit()
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return validatedSource{}, err
	}
	if int64(len(data)) > limit {
		return validatedSource{}, ErrImportLimit
	}
	if pdfOnly && !bytes.HasPrefix(data, []byte("%PDF-")) {
		return validatedSource{}, ErrNotPDF
	}
	mime, pages, width, height, err := ValidateImportBytes(data)
	return validatedSource{data, mime, pages, width, height}, err
}

// attachSource commits the draft and its new source together.
func (s *Service) attachSource(ctx context.Context, tx pgx.Tx, owner string, d ImportDraft, filename string, source validatedSource) (ImportDraft, error) {
	var total int64
	for _, a := range d.Sources {
		total += a.Size
	}
	if total+int64(len(source.data)) > 200<<20 {
		return d, ErrImportLimit
	}
	object, err := s.store.Save(ctx, bytes.NewReader(source.data))
	if err != nil {
		return d, fmt.Errorf("%w: %w", ErrAssetStore, err)
	}
	committed := false
	defer func() {
		if !committed {
			s.rollbackObject(ctx, tx, owner, object.Key)
		}
	}()
	a := ImportAsset{
		ID: uuid.NewString(), StorageKey: object.Key, Filename: filename, MIME: source.mime,
		Size: object.Size, Checksum: object.Checksum, PageCount: source.pages, Width: source.width, Height: source.height,
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO import_assets(id,user_id,storage_key,original_filename,mime_type,size_bytes,checksum_sha256,page_count,width,height)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING created_at`,
		a.ID, owner, a.StorageKey, a.Filename, a.MIME, a.Size, a.Checksum, a.PageCount, a.Width, a.Height).Scan(&a.CreatedAt)
	if err != nil {
		return d, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO draft_sources VALUES($1,$2)`, d.ID, a.ID); err != nil {
		return d, err
	}
	d.Sources = append(d.Sources, a)
	// Keep the complete source available for replacement and range selection.
	count := min(source.pages, MaxPreparedPages-len(d.Manifest.Pages))
	if source.mime != "application/pdf" && reworkedPages(d.Manifest, d.Sources) >= MaxReworkedPages {
		count = 0
	}
	for n := range count {
		d.Manifest.Pages = append(d.Manifest.Pages, PageEdit{ID: uuid.NewString(), SourceID: a.ID, Page: n})
	}
	if d.Metadata.Title == "" && !d.IMSLPAutoFill.TitleEdited {
		d.Metadata.Title = strings.TrimSuffix(filename, ".pdf")
		// The filename is an automatic fallback, not a user edit. Own it so
		// choosing a work later can replace it.
		d.IMSLPAutoFill.Title = &d.Metadata.Title
	}
	result, err := commitDraft(ctx, tx, d)
	committed = err == nil
	return result, err
}

func (s *Service) ImportSource(ctx context.Context, owner, draftID, assetID string) (ImportAsset, assets.ReadSeekCloser, error) {
	var a ImportAsset
	err := s.pool.QueryRow(ctx, `SELECT a.id,a.storage_key,a.original_filename,a.mime_type,a.created_at FROM import_assets a JOIN draft_sources ds ON ds.asset_id=a.id JOIN import_drafts d ON d.id=ds.draft_id WHERE a.id=$1 AND d.id=$2 AND a.user_id=$3 AND d.user_id=$3 AND NOT d.finalized AND d.updated_at>now()-interval '7 days'`, assetID, draftID, owner).Scan(&a.ID, &a.StorageKey, &a.Filename, &a.MIME, &a.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, nil, ErrNotFound
	}
	if err != nil {
		return a, nil, err
	}
	reader, err := s.store.Open(ctx, a.StorageKey)
	if errors.Is(err, fs.ErrNotExist) {
		err = ErrNotFound
	}
	return a, reader, err
}
