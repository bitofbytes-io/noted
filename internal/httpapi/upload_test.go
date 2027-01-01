package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestImportUploadParseErrors(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TMPDIR", dir)
	router := testRouter(&duplicateBackend{fakeBackend: &fakeBackend{}}, 2<<20)
	path := testDraftPath + "/sources"
	for name, request := range map[string]*http.Request{
		"not multipart":                   httptest.NewRequest(http.MethodPost, path, nil),
		"over body limit":                 draftRequest(t, path, 1, make([]byte, 3<<20)),
		"bad query with disk-backed file": draftRequest(t, path+"?bad=%zz", 1, make([]byte, 2<<20)),
	} {
		response := serve(router, request)
		if response.Code != http.StatusRequestEntityTooLarge || response.Body.String() != `{"error":"file must fit the upload limit"}`+"\n" {
			t.Errorf("%s: %d %s", name, response.Code, response.Body.String())
		}
	}
	assertNoUploadFiles(t, dir)
}

func TestShortcutUploadCleansUpDiskBackedFile(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TMPDIR", dir)
	backend := &fakeShortcutBackend{}
	router := shortcutRouter(backend, newFakeShortcutAuth(), "development", 2<<20)
	token := createToken(t, router)
	content := "%PDF-" + strings.Repeat("x", 1<<20)
	response := serve(router, shortcutUpload(t, token, "score.pdf", "application/pdf", content))
	if response.Code != http.StatusCreated || backend.body != content {
		t.Fatalf("disk-backed upload: %d %s", response.Code, response.Body.String())
	}
	assertNoUploadFiles(t, dir)
}

func assertNoUploadFiles(t *testing.T, dir string) {
	t.Helper()
	files, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 0 {
		t.Fatalf("upload left %d temporary files", len(files))
	}
}
