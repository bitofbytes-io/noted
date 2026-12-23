package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/bitofbytes-io/noted/internal/app"
)

func TestContinuePieceForTheCurrentUser(t *testing.T) {
	fake := &fakeBackend{}
	router := testRouter(fake, 1024)
	response := serve(router, httptest.NewRequest(http.MethodGet, "/api/pieces/continue", nil))
	if response.Code != http.StatusOK || fake.continueUserID != testUserID ||
		response.Body.String() != "{\"piece\":null}\n" {
		t.Fatalf("nothing to continue: %d %q user=%q", response.Code, response.Body.String(), fake.continueUserID)
	}

	fake.continued = &app.Piece{ID: testPieceID, Title: "Nocturne"}
	response = serve(router, httptest.NewRequest(http.MethodGet, "/api/pieces/continue", nil))
	if response.Code != http.StatusOK ||
		!strings.Contains(response.Body.String(), `"id":"`+testPieceID+`","title":"Nocturne"`) {
		t.Fatalf("continue: %d %s", response.Code, response.Body.String())
	}
}

func TestPreferencesReadAndWriteForTheCurrentUser(t *testing.T) {
	fake := &fakeBackend{}
	router := testRouter(fake, 1024)
	response := serve(router, httptest.NewRequest(http.MethodGet, "/api/account/preferences", nil))
	if response.Code != http.StatusOK || fake.preferencesUserID != testUserID ||
		!strings.Contains(response.Body.String(), `"libraryFilter":"current"`) ||
		!strings.Contains(response.Body.String(), `"librarySort":"title"`) {
		t.Fatalf("get preferences: %d %s", response.Code, response.Body.String())
	}
	request := httptest.NewRequest(http.MethodPut, "/api/account/preferences", strings.NewReader(`{"libraryFilter":"favorites"}`))
	response = serve(router, request)
	if response.Code != http.StatusOK || fake.preferencesPatch.LibraryFilter == nil ||
		*fake.preferencesPatch.LibraryFilter != "favorites" || fake.preferencesPatch.LibrarySort != nil ||
		!strings.Contains(response.Body.String(), `"libraryFilter":"favorites"`) {
		t.Fatalf("put preferences: %d %s", response.Code, response.Body.String())
	}
	// Only the sort: the filter is left as it was saved.
	request = httptest.NewRequest(http.MethodPut, "/api/account/preferences", strings.NewReader(`{"librarySort":"composer"}`))
	response = serve(router, request)
	if response.Code != http.StatusOK || fake.preferencesPatch.LibraryFilter != nil ||
		fake.preferencesPatch.LibrarySort == nil || *fake.preferencesPatch.LibrarySort != "composer" ||
		!strings.Contains(response.Body.String(), `"librarySort":"composer"`) {
		t.Fatalf("put sort preference: %d %s", response.Code, response.Body.String())
	}
	request = httptest.NewRequest(http.MethodPut, "/api/account/preferences", strings.NewReader(`{"theme":"dark"}`))
	response = serve(router, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("unknown preference: %d %s", response.Code, response.Body.String())
	}
}

func TestCreateAndPatchPieceFields(t *testing.T) {
	fake := &fakeBackend{}
	router := testRouter(fake, 1024)
	body := strings.NewReader(`{
		"title":"Prelude","status":"learning","opus":"Op. 10","musicKey":"C♯ minor",
		"sourceUrl":"https://scores.example.test/prelude",
		"listeningUrl":"https://listen.example.test/prelude"
	}`)
	response := serve(router, httptest.NewRequest(http.MethodPost, "/api/pieces/", body))
	input := fake.createInput
	if response.Code != http.StatusCreated || fake.createUserID != testUserID ||
		response.Header().Get("Location") != "/api/pieces/"+testPieceID ||
		!strings.Contains(response.Body.String(), `"listeningUrl":"https://listen.example.test/prelude"`) {
		t.Fatalf("create: %d user=%q headers=%v body=%s", response.Code, fake.createUserID, response.Header(), response.Body.String())
	}
	if input.Status == nil || *input.Status != "learning" || input.Opus != "Op. 10" || input.MusicKey != "C♯ minor" ||
		input.SourceURL != "https://scores.example.test/prelude" || input.ListeningURL != "https://listen.example.test/prelude" {
		t.Fatalf("create fields: %+v", input)
	}

	path := "/api/pieces/" + testPieceID + "/"
	body = strings.NewReader(`{"status":"shelved","listeningUrl":"https://listen.example.test/revised"}`)
	response = serve(router, httptest.NewRequest(http.MethodPatch, path, body))
	patch := fake.patchInput
	if response.Code != http.StatusOK || fake.patchUserID != testUserID || fake.patchPieceID != testPieceID ||
		patch.Status == nil || *patch.Status != "shelved" ||
		patch.ListeningURL == nil || *patch.ListeningURL != "https://listen.example.test/revised" {
		t.Fatalf("patch: %d patch=%+v body=%s", response.Code, patch, response.Body.String())
	}
	if patch.Opus != nil || patch.MusicKey != nil {
		t.Fatal("missing fields became clears")
	}

	body = strings.NewReader(`{"opus":"","musicKey":""}`)
	response = serve(router, httptest.NewRequest(http.MethodPatch, path, body))
	patch = fake.patchInput
	if response.Code != http.StatusOK || fake.patchUserID != testUserID || fake.patchPieceID != testPieceID ||
		patch.Opus == nil || *patch.Opus != "" || patch.MusicKey == nil || *patch.MusicKey != "" {
		t.Fatalf("explicit clear lost: %d patch=%+v", response.Code, patch)
	}
}

func TestReaderStateChecksumConflictReturns409(t *testing.T) {
	fake := &fakeBackend{readerError: app.ErrPDFChanged}
	checksum := strings.Repeat("a", 64)
	request := httptest.NewRequest(
		http.MethodPut,
		"/api/pieces/"+testPieceID+"/reader-state",
		strings.NewReader(`{"pieceId":"`+testPieceID+`","pdfChecksumSha256":"`+checksum+`","mode":"page","lastPage":2,"scrollPosition":0,"zoom":1,"scrollSpeed":5,"scrollPaused":true}`),
	)
	request.Header.Set("Content-Type", "application/json")
	response := serve(testRouter(fake, 1024), request)

	if response.Code != http.StatusConflict ||
		!strings.Contains(response.Body.String(), "score PDF changed") {
		t.Fatalf("expected PDF conflict, got %d %s", response.Code, response.Body.String())
	}
	if fake.readerState.PDFChecksumSHA256 != checksum || fake.readerState.LastPage != 2 {
		t.Fatalf("reader state checksum was not passed to the backend: %+v", fake.readerState)
	}
}

func TestCreateReturnsListeningURLValidationError(t *testing.T) {
	fake := &fakeBackend{createErr: &app.ValidationError{Message: "listening URL must be an http or https URL"}}
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/pieces/",
		strings.NewReader(`{"title":"Prelude","listeningUrl":"file:///tmp/recording.mp3"}`),
	)
	response := serve(testRouter(fake, 1024), request)
	if response.Code != http.StatusBadRequest ||
		!strings.Contains(response.Body.String(), "listening URL must be an http or https URL") {
		t.Fatalf("expected listening URL validation failure, got %d %s", response.Code, response.Body.String())
	}
}

func TestAppearanceChangesUseSessionOwner(t *testing.T) {
	fake := &fakeBackend{}
	router := testRouter(fake, 1024)
	patch := func(body string) int {
		return serve(router, httptest.NewRequest(http.MethodPatch, "/api/library/appearances", strings.NewReader(body))).Code
	}
	if status := patch(`[{"userId":"other"}]`); status != http.StatusBadRequest || fake.appearanceUserID != "" {
		t.Fatalf("accepted user override: %d", status)
	}
	body := `[{"pieceId":"` + testPieceID + `","before":null,"after":{"scene":"moon","motif":"lake","cloth":"pine","foil":"pewter","layout":"classic"}}]`
	if status := patch(body); status != http.StatusNoContent || fake.appearanceUserID != testUserID || len(fake.appearanceChanges) != 1 || fake.appearanceChanges[0].PieceID != testPieceID {
		t.Fatalf("unexpected appearance write: %d", status)
	}
	fake.appearanceErr = app.ErrAppearanceChanged
	if status := patch(body); status != http.StatusConflict {
		t.Fatalf("stale appearance: %d", status)
	}
}
