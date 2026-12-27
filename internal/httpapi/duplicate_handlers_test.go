package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/bitofbytes-io/noted/internal/app"
)

type duplicateBackend struct {
	*fakeBackend
	ImportBackend
	result app.FinalizeResult
	owner  string
}

func (b *duplicateBackend) FinalizeImport(_ context.Context, owner, _ string, _ int64, _ io.Reader) (app.FinalizeResult, error) {
	b.owner = owner
	return b.result, nil
}

func TestDuplicateFinalizeResponseKeepsPieceShape(t *testing.T) {
	for _, duplicate := range []*app.DuplicatePiece{nil, {ID: "existing", Title: "<b>Existing score</b>"}} {
		backend := &duplicateBackend{
			fakeBackend: &fakeBackend{},
			result: app.FinalizeResult{
				Piece:       app.Piece{ID: "saved", Title: "Saved score"},
				DuplicateOf: duplicate,
			},
		}
		response := serve(testRouter(backend, 1024), draftRequest(t, testDraftPath+"/finalize", 1, []byte("pdf")))
		var result app.FinalizeResult
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &result) != nil || result.ID != "saved" || result.Title != "Saved score" || backend.owner != testUserID {
			t.Fatal("piece response compatibility", response.Code, response.Body.String())
		}
		if duplicate == nil {
			if bytes.Contains(response.Body.Bytes(), []byte("duplicateOf")) {
				t.Fatal("absent warning should be omitted")
			}
		} else if result.DuplicateOf == nil || *result.DuplicateOf != *duplicate {
			t.Fatal("warning metadata changed")
		}
	}
}

func (b *duplicateBackend) CancelImport(ctx context.Context, owner, id string, _ int64) error {
	return b.DeleteImport(ctx, owner, id)
}
func (b *duplicateBackend) DeleteImport(_ context.Context, owner, _ string) error {
	b.owner = owner
	return app.ErrConflict
}

func TestDiscardFinalizedImportReturnsConflict(t *testing.T) {
	backend := &duplicateBackend{fakeBackend: &fakeBackend{}}
	request := httptest.NewRequest(http.MethodDelete, testDraftPath, nil)
	response := serve(testRouter(backend, 1024), request)
	if response.Code != http.StatusConflict || backend.owner != testUserID {
		t.Fatal("finalized discard response", response.Code, response.Body.String())
	}
	var body struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body.Error != app.ErrConflict.Error() {
		t.Fatal("missing recoverable conflict error", response.Body.String(), err)
	}
}
