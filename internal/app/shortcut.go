package app

import (
	"context"
	"errors"
	"io"
)

// ErrNotPDF means a Send to Noted upload was not a PDF.
var ErrNotPDF = errors.New("only PDF files can be sent")

// ShortcutImport reports where a PDF sent from the iOS Shortcut landed.
// Headline and Message are the notification the Shortcut shows as is, so its
// copy lives here, under test, rather than in Shortcut actions.
type ShortcutImport struct {
	DraftID   string `json:"draftId"`
	DraftPath string `json:"draftPath"`
	Title     string `json:"title"`
	Composer  string `json:"composer"`
	Filename  string `json:"filename"`
	Headline  string `json:"headline"`
	Message   string `json:"message"`
}

// AllowShortcutImport applies the per-user Send to Noted limit (10 a minute).
func (s *Service) AllowShortcutImport(owner string) bool {
	return s.shortcuts.allow(owner)
}

// ShortcutImport files a PDF sent from the iOS Shortcut as a new draft,
// prefilled from the work when the filename names an IMSLP file. It never
// looks for an existing draft: starting in Noted goes through the IMSLP panel's
// own Add downloaded PDF. The filename is stored as the source's name and is
// never a storage path.
func (s *Service) ShortcutImport(ctx context.Context, owner, filename string, reader io.Reader) (ShortcutImport, error) {
	source, err := s.readSource(reader, true)
	if err != nil {
		return ShortcutImport{}, err
	}

	var work *IMSLPWork
	if number, ok := imslpFileNumberOf(filename); ok {
		if found, ok := s.imslp.resolveFile(number); ok {
			work = &found
		}
	}
	input := CreateImport{}
	if work != nil {
		input.SourceURL = work.URL
	}
	tx, err := s.ownerTx(ctx, owner)
	if err != nil {
		return ShortcutImport{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // Best-effort cleanup after commit or failure.
	d, err := s.createImportTx(ctx, tx, owner, input, work)
	if err != nil {
		return ShortcutImport{}, err
	}
	attached, err := s.attachSource(ctx, tx, owner, d, filename, source)
	if err != nil {
		return ShortcutImport{}, err
	}
	return shortcutResult(attached, filename), nil
}

func shortcutResult(d ImportDraft, filename string) ShortcutImport {
	result := ShortcutImport{
		DraftID:   d.ID,
		DraftPath: "/prepare/" + d.ID,
		Title:     d.Metadata.Title,
		Composer:  d.Metadata.Composer,
		Filename:  filename,
		Headline:  d.Metadata.Title,
		Message:   "New draft created.",
	}
	if result.Headline == "" {
		result.Headline = "Untitled score"
	}
	if result.Composer != "" {
		result.Headline += " — " + result.Composer
	}
	return result
}
