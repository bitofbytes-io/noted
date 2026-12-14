package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/bitofbytes-io/noted/internal/app"
	"github.com/bitofbytes-io/noted/internal/assets"
	"github.com/bitofbytes-io/noted/internal/auth"
	"github.com/bitofbytes-io/noted/internal/config"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestIntegrationShortcutImportEndToEnd sends a PDF through the real router,
// token store, import service and local asset store. IMSLP prefill is covered
// in internal/app, so this file name has no IMSLP number.
func TestIntegrationShortcutImportEndToEnd(t *testing.T) {
	url := os.Getenv("NOTED_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NOTED_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store, err := assets.NewLocalStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	email := "shortcut-e2e-" + uuid.NewString() + "@example.test"
	defer func() {
		// Remove references before the user cascade deletes their import assets.
		if _, err := pool.Exec(context.Background(), `DELETE FROM import_drafts WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, email); err != nil {
			t.Error(err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM pieces WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, email); err != nil {
			t.Error(err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM users WHERE email=$1`, email); err != nil {
			t.Error(err)
		}
	}()
	router := NewRouter(app.NewService(pool, store, 1<<20), auth.NewService(pool, nil, time.Hour), config.Config{
		AppEnv: "test", AuthMode: "development", DevUserEmail: email,
		MaxUploadBytes: 1 << 20, AllowedOrigin: testAllowedOrigin,
	}, nil)
	pdf, err := os.ReadFile("../../testdata/fixtures/noted-exercise.pdf")
	if err != nil {
		t.Fatal(err)
	}

	response := serve(router, httptest.NewRequest(http.MethodPost, "/api/account/shortcut-token", nil))
	var created struct {
		Token string `json:"token"`
	}
	if response.Code != http.StatusCreated || json.Unmarshal(response.Body.Bytes(), &created) != nil ||
		len(created.Token) != 43 || strings.Contains(response.Body.String(), "installUrl") {
		t.Fatalf("create token: %d %s", response.Code, response.Body.String())
	}

	response = serve(router, shortcutUpload(t, created.Token, "Prelude - Example.pdf", "application/pdf", string(pdf)))
	var result app.ShortcutImport
	if response.Code != http.StatusCreated || json.Unmarshal(response.Body.Bytes(), &result) != nil ||
		result.Message != "New draft created." || result.Title != "Prelude - Example" || result.DraftPath != "/prepare/"+result.DraftID {
		t.Fatalf("import: %d %s", response.Code, response.Body.String())
	}
	response = serve(router, httptest.NewRequest(http.MethodGet, "/api/imports/"+result.DraftID+"/", nil))
	var draft app.ImportDraft
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &draft) != nil ||
		len(draft.Sources) != 1 || draft.Sources[0].Size != int64(len(pdf)) || len(draft.Manifest.Pages) == 0 {
		t.Fatalf("draft after import: %d %s", response.Code, response.Body.String())
	}
	response = serve(router, httptest.NewRequest(http.MethodGet,
		"/api/imports/"+result.DraftID+"/sources/"+draft.Sources[0].ID, nil))
	if response.Code != http.StatusOK || response.Body.String() != string(pdf) {
		t.Fatalf("stored source: %d, %d bytes", response.Code, response.Body.Len())
	}

	var status auth.ShortcutTokenStatus
	response = serve(router, httptest.NewRequest(http.MethodGet, "/api/account/shortcut-token", nil))
	if json.Unmarshal(response.Body.Bytes(), &status) != nil || !status.Active || status.LastUsedAt == nil {
		t.Fatalf("token status after use: %s", response.Body.String())
	}

	// An unedited single-PDF re-share returns original bytes from the browser
	// worker. Submit those bytes through the real finalize route twice.
	var firstPiece app.FinalizeResult
	for i := range 2 {
		if i == 1 {
			response = serve(router, shortcutUpload(t, created.Token, "Same edition.pdf", "application/pdf", string(pdf)))
			if response.Code != http.StatusCreated || json.Unmarshal(response.Body.Bytes(), &result) != nil {
				t.Fatal("re-share draft failed")
			}
			response = serve(router, httptest.NewRequest(http.MethodGet, "/api/imports/"+result.DraftID+"/", nil))
			if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &draft) != nil {
				t.Fatal("re-share draft read failed")
			}
		}
		finalizePath := "/api/imports/" + draft.ID + "/finalize"
		response = serve(router, draftRequest(t, finalizePath, draft.Revision, pdf))
		var saved app.FinalizeResult
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &saved) != nil || saved.PDF == nil {
			t.Fatalf("finalize: %d %s", response.Code, response.Body.String())
		}
		if i == 0 {
			firstPiece = saved
			if saved.DuplicateOf != nil {
				t.Fatal("first score was a duplicate")
			}
		} else if saved.ID == firstPiece.ID || saved.DuplicateOf == nil || saved.DuplicateOf.ID != firstPiece.ID {
			t.Fatal("re-share did not return advisory existing piece")
		}
		response = serve(router, httptest.NewRequest(http.MethodGet, saved.PDF.ContentURL, nil))
		if response.Code != http.StatusOK || response.Body.String() != string(pdf) {
			t.Fatal("saved copy changed the original PDF bytes")
		}
		response = serve(router, draftRequest(t, finalizePath, draft.Revision, nil))
		var retry app.FinalizeResult
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &retry) != nil || retry.ID != saved.ID ||
			(i == 1 && (retry.DuplicateOf == nil || retry.DuplicateOf.ID != firstPiece.ID)) {
			t.Fatal("HTTP finalize retry changed result")
		}
	}

	if response = serve(router, shortcutUpload(t, created.Token, "notes.txt", "text/plain", "hello")); response.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("text file: %d %s", response.Code, response.Body.String())
	}
	if response = serve(router, shortcutUpload(t, created.Token, "fake.pdf", "application/pdf", "not a pdf")); response.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("non-PDF bytes: %d %s", response.Code, response.Body.String())
	}
	// A damaged PDF is the user's to fix: 400, worded for the Shortcut's
	// notification without pdfcpu's internals.
	if response = serve(router, shortcutUpload(t, created.Token, "damaged.pdf", "application/pdf", string(pdf[:len(pdf)/2]))); response.Code != http.StatusBadRequest ||
		response.Body.String() != "{\"error\":\"PDF must be readable and unencrypted\"}\n" {
		t.Fatalf("damaged PDF: %d %s", response.Code, response.Body.String())
	}

	if response = serve(router, httptest.NewRequest(http.MethodDelete, "/api/account/shortcut-token", nil)); response.Code != http.StatusNoContent {
		t.Fatalf("turn off: %d", response.Code)
	}
	if response = serve(router, shortcutUpload(t, created.Token, "Prelude - Example.pdf", "application/pdf", string(pdf))); response.Code != http.StatusUnauthorized {
		t.Fatalf("turned-off token: %d %s", response.Code, response.Body.String())
	}
}
