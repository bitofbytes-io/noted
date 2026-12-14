package app_test

import (
	"bytes"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/bitofbytes-io/noted/internal/app"
	"github.com/bitofbytes-io/noted/internal/auth"
)

func TestIntegrationUserOwnership(t *testing.T) {
	ctx, pool, service := librarySetup(t)
	userA := developmentUser(t, ctx, pool, "owner-a@example.test")
	userB := developmentUser(t, ctx, pool, "owner-b@example.test")
	googleAuth := auth.NewService(pool, []string{"owner-a@example.test"}, time.Hour)
	googleUser, err := googleAuth.AuthenticateGoogle(ctx, auth.GoogleIdentity{
		Subject: "google-owner-a", Email: "OWNER-A@example.test",
		DisplayName: "Owner A", Verified: true,
	})
	if err != nil || googleUser.ID != userA.ID {
		t.Fatalf("linked Google user = %+v, error = %v", googleUser, err)
	}
	if _, err := googleAuth.AuthenticateGoogle(ctx, auth.GoogleIdentity{
		Subject: "not-allowed", Email: "other@example.test", Verified: true,
	}); !errors.Is(err, auth.ErrEmailNotAllowed) {
		t.Fatalf("disallowed Google identity error = %v", err)
	}
	token, _, err := googleAuth.NewSession(ctx, userA.ID, "integration-test", "192.0.2.10")
	if err != nil {
		t.Fatal(err)
	}
	var storedHash string
	if err := pool.QueryRow(ctx, `
		SELECT encode(token_hash,'hex') FROM user_sessions WHERE user_id=$1`,
		userA.ID).Scan(&storedHash); err != nil {
		t.Fatal(err)
	}
	if storedHash == "" || storedHash == token {
		t.Fatal("database did not store only the opaque session token hash")
	}
	resolved, expiresAt, err := googleAuth.ResolveSession(ctx, token)
	if err != nil || resolved.ID != userA.ID {
		t.Fatalf("resolved user = %+v, error = %v", resolved, err)
	}
	if remaining := time.Until(expiresAt); remaining < 59*time.Minute || remaining > time.Hour {
		t.Fatalf("session expiry remaining = %v, want about 1h", remaining)
	}
	secondToken, _, err := googleAuth.NewSession(ctx, userA.ID, "integration-test-2", "192.0.2.11")
	if err != nil {
		t.Fatal(err)
	}
	authWithoutUserA := auth.NewService(pool, []string{"owner-b@example.test"}, time.Hour)
	if _, _, err := authWithoutUserA.ResolveSession(ctx, token); !errors.Is(err, auth.ErrNotAuthenticated) {
		t.Fatalf("removed allow-list user resolved with error %v", err)
	}
	if _, _, err := googleAuth.ResolveSession(ctx, secondToken); !errors.Is(err, auth.ErrNotAuthenticated) {
		t.Fatalf("second session for removed allow-list user resolved with error %v", err)
	}
	var remainingSessions int
	if err := pool.QueryRow(
		ctx, `SELECT count(*) FROM user_sessions WHERE user_id=$1`, userA.ID,
	).Scan(&remainingSessions); err != nil {
		t.Fatal(err)
	}
	if remainingSessions != 0 {
		t.Fatalf("remaining sessions for removed allow-list user = %d, want 0", remainingSessions)
	}

	pieceA, err := service.CreatePiece(ctx, userA.ID, app.PieceInput{
		Title: "Private prelude", Composer: "Composer A", Favorite: true,
		SourceURL:    "https://scores.example.test/prelude",
		ListeningURL: "  https://listen.example.test/prelude  ",
	})
	if err != nil {
		t.Fatal(err)
	}
	if pieceA.SourceURL != "https://scores.example.test/prelude" ||
		pieceA.ListeningURL != "https://listen.example.test/prelude" {
		t.Fatalf("created piece URLs = source %q, listening %q", pieceA.SourceURL, pieceA.ListeningURL)
	}
	pieceB, err := service.CreatePiece(ctx, userB.ID, app.PieceInput{
		Title: "Private sonata", Composer: "Composer B",
	})
	if err != nil {
		t.Fatal(err)
	}
	listA, err := service.ListPieces(ctx, userA.ID, app.ListOptions{Sort: app.SortTitle})
	if err != nil || len(listA) != 1 || listA[0].ID != pieceA.ID {
		t.Fatalf("user A list = %+v, error = %v", listA, err)
	}
	if listA[0].ListeningURL != pieceA.ListeningURL {
		t.Fatalf("user A list listening URL = %q, want %q", listA[0].ListeningURL, pieceA.ListeningURL)
	}
	listB, err := service.ListPieces(ctx, userB.ID, app.ListOptions{Sort: app.SortTitle})
	if err != nil || len(listB) != 1 || listB[0].ID != pieceB.ID {
		t.Fatalf("user B list = %+v, error = %v", listB, err)
	}
	// A search matches only the searcher's own pieces, however well another
	// user's piece matches it.
	for _, query := range []string{"private", "composer", "sonata", "composer b"} {
		found, err := service.ListPieces(ctx, userA.ID, app.ListOptions{Query: query, Sort: app.SortTitle})
		if err != nil {
			t.Fatal(err)
		}
		for _, piece := range found {
			if piece.ID != pieceA.ID {
				t.Fatalf("user A search %q found another user's piece %+v", query, piece)
			}
		}
	}

	if _, err := service.GetPiece(ctx, userB.ID, pieceA.ID); !errors.Is(err, app.ErrNotFound) {
		t.Fatalf("cross-user GetPiece error = %v", err)
	}
	if _, err := service.UpdatePiece(ctx, userB.ID, pieceA.ID, app.PiecePatch{}); !errors.Is(err, app.ErrNotFound) {
		t.Fatalf("cross-user UpdatePiece error = %v", err)
	}
	updatedListeningURL := "https://listen.example.test/prelude-revised"
	updatedA, err := service.UpdatePiece(ctx, userA.ID, pieceA.ID, app.PiecePatch{
		ListeningURL: &updatedListeningURL,
	})
	if err != nil {
		t.Fatal(err)
	}
	if updatedA.ListeningURL != updatedListeningURL || updatedA.SourceURL != pieceA.SourceURL {
		t.Fatalf("updated piece URLs = source %q, listening %q", updatedA.SourceURL, updatedA.ListeningURL)
	}
	if err := service.DeletePiece(ctx, userB.ID, pieceA.ID); !errors.Is(err, app.ErrNotFound) {
		t.Fatalf("cross-user DeletePiece error = %v", err)
	}
	fixture := app.ExercisePDF(t)
	draft, err := service.CreateImport(ctx, userA.ID, app.CreateImport{PieceID: pieceA.ID})
	if err != nil {
		t.Fatal(err)
	}
	if draft, err = service.UploadImportSource(
		ctx, userA.ID, draft.ID, "score.pdf", draft.Revision, bytes.NewReader(fixture),
	); err != nil {
		t.Fatal(err)
	}
	if _, err := service.FinalizeImport(
		ctx, userA.ID, draft.ID, draft.Revision, bytes.NewReader(fixture),
	); err != nil {
		t.Fatal(err)
	}
	if _, reader, err := service.PDFSource(ctx, userB.ID, pieceA.ID); !errors.Is(err, app.ErrNotFound) {
		if reader != nil {
			if err := reader.Close(); err != nil {
				t.Error(err)
			}
		}
		t.Fatalf("cross-user PDFSource error = %v", err)
	}
	if _, err := service.GetReaderState(ctx, userB.ID, pieceA.ID); !errors.Is(err, app.ErrNotFound) {
		t.Fatalf("cross-user GetReaderState error = %v", err)
	}
	if _, err := service.PutReaderState(ctx, userB.ID, pieceA.ID, app.ReaderState{
		PDFChecksumSHA256: strings.Repeat("a", 64), Mode: "page", LastPage: 1,
		Zoom: 1, ScrollSpeed: 5, ScrollPaused: true,
	}); !errors.Is(err, app.ErrNotFound) {
		t.Fatalf("cross-user PutReaderState error = %v", err)
	}
}
