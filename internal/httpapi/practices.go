package httpapi

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

func (h *Handler) practice(w http.ResponseWriter, r *http.Request) {
	id, ok := pieceID(w, r)
	if !ok {
		return
	}
	record := r.Method == http.MethodPut
	created, err := h.backend.SetPractice(r.Context(), currentUser(r).ID, id, chi.URLParam(r, "date"), record)
	switch {
	case err != nil:
		handleError(w, err)
	case !record:
		w.WriteHeader(http.StatusNoContent)
	case created:
		w.WriteHeader(http.StatusCreated)
	default:
		w.WriteHeader(http.StatusOK)
	}
}
