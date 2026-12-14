package httpapi

import (
	"net/http"
	"net/url"
	"strconv"

	"github.com/bitofbytes-io/noted/internal/app"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

func parsePieceFilters(query url.Values) (app.ListOptions, error) {
	options := app.ListOptions{Query: query.Get("q")}
	if value := query.Get("favorite"); value != "" {
		favorite, err := strconv.ParseBool(value)
		if err != nil {
			return app.ListOptions{}, &app.ValidationError{Message: "favorite must be true or false"}
		}
		options.Favorite = &favorite
	}
	var err error
	options.Statuses, err = app.ParseStatusFilter(query.Get("status"), options.Query)
	return options, err
}

func (h *Handler) listPieces(writer http.ResponseWriter, request *http.Request) {
	query := request.URL.Query()
	options, err := parsePieceFilters(query)
	if err != nil {
		handleError(writer, err)
		return
	}
	options.Sort, err = app.ParseSort(query.Get("sort"))
	if err != nil {
		handleError(writer, err)
		return
	}
	// The library loads summaries once and filters them itself; fields=summary
	// leaves out the notes and adds each piece's folded search text.
	switch query.Get("fields") {
	case "":
		pieces, err := h.backend.ListPieces(request.Context(), currentUser(request).ID, options)
		writeResult(writer, http.StatusOK, pieces, err)
	case "summary":
		summaries, err := h.backend.ListPieceSummaries(request.Context(), currentUser(request).ID, options)
		writeResult(writer, http.StatusOK, summaries, err)
	default:
		writeError(writer, http.StatusBadRequest, "fields must be summary")
	}
}

// continuePiece answers {"piece": null} when nothing was played recently.
func (h *Handler) continuePiece(writer http.ResponseWriter, request *http.Request) {
	piece, err := h.backend.ContinuePiece(request.Context(), currentUser(request).ID)
	writeResult(writer, http.StatusOK, map[string]*app.Piece{"piece": piece}, err)
}

func (h *Handler) getPiece(writer http.ResponseWriter, request *http.Request) {
	id, ok := pieceID(writer, request)
	if !ok {
		return
	}
	piece, err := h.backend.GetPiece(request.Context(), currentUser(request).ID, id)
	writeResult(writer, http.StatusOK, piece, err)
}

func (h *Handler) createPiece(writer http.ResponseWriter, request *http.Request) {
	var input app.PieceInput
	if err := decodeJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}
	piece, err := h.backend.CreatePiece(request.Context(), currentUser(request).ID, input)
	if err != nil {
		handleError(writer, err)
		return
	}
	writer.Header().Set("Location", "/api/pieces/"+piece.ID)
	writeJSON(writer, http.StatusCreated, piece)
}

func (h *Handler) updatePiece(writer http.ResponseWriter, request *http.Request) {
	id, ok := pieceID(writer, request)
	if !ok {
		return
	}
	var patch app.PiecePatch
	if err := decodeJSON(request, &patch); err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}
	piece, err := h.backend.UpdatePiece(request.Context(), currentUser(request).ID, id, patch)
	writeResult(writer, http.StatusOK, piece, err)
}

func (h *Handler) deletePiece(writer http.ResponseWriter, request *http.Request) {
	id, ok := pieceID(writer, request)
	if !ok {
		return
	}
	if err := h.backend.DeletePiece(request.Context(), currentUser(request).ID, id); err != nil {
		handleError(writer, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}

func pieceID(writer http.ResponseWriter, request *http.Request) (string, bool) {
	id := chi.URLParam(request, "pieceID")
	if _, err := uuid.Parse(id); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid piece id")
		return "", false
	}
	return id, true
}
