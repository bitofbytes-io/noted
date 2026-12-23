package httpapi

import (
	"net/http/httptest"
	"testing"
)

func TestPracticeRoutes(t *testing.T) {
	router := testRouter(&fakeBackend{}, 1024)
	for _, tc := range []struct {
		method, date string
		status       int
	}{
		{"PUT", "2026-12-23", 201}, {"PUT", "2026-12-22", 200}, {"DELETE", "2026-12-23", 204},
	} {
		r := httptest.NewRequest(tc.method, "/api/pieces/"+testPieceID+"/practices/"+tc.date, nil)
		if got := serve(router, r); got.Code != tc.status {
			t.Fatalf("%s %s returned %d", tc.method, tc.date, got.Code)
		}
	}
}
