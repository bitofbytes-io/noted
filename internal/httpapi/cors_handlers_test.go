package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/bitofbytes-io/noted/internal/config"
)

func TestCORSRejectsStateChangingRequestsFromMismatchedOriginBeforeAuthentication(t *testing.T) {
	jsonRequest := func(method, path, body string) *http.Request {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		return req
	}
	for name, request := range map[string]*http.Request{
		"post":      jsonRequest(http.MethodPost, "/api/pieces/", `{"title":"Prelude"}`),
		"patch":     jsonRequest(http.MethodPatch, "/api/pieces/"+testPieceID+"/", `{"title":"Prelude"}`),
		"put":       jsonRequest(http.MethodPut, "/api/pieces/"+testPieceID+"/reader-state", `{}`),
		"delete":    jsonRequest(http.MethodDelete, "/api/pieces/"+testPieceID+"/", ""),
		"multipart": draftRequest(t, testDraftPath+"/sources", 1, []byte("%PDF-safe")),
	} {
		t.Run(name, func(t *testing.T) {
			fake := &fakeBackend{}
			authenticator := &fakeAuthenticator{}
			router := NewRouter(fake, authenticator, config.Config{
				AppEnv: "test", AuthMode: "development", DevUserEmail: "learner@noted.local",
				MaxUploadBytes: 1024, AllowedOrigin: testAllowedOrigin,
			}, nil)
			request.Header.Set("Origin", "https://untrusted.example.test")
			response := serve(router, request)

			if response.Code != http.StatusForbidden ||
				response.Body.String() != "{\"error\":\"request origin is not allowed\"}\n" {
				t.Fatalf("unexpected rejection: %d %q", response.Code, response.Body.String())
			}
			if authenticator.ensureDevelopmentUserCalls != 0 {
				t.Fatalf("authentication calls = %d, want 0", authenticator.ensureDevelopmentUserCalls)
			}
			if fake.createUserID != "" || fake.patchUserID != "" {
				t.Fatalf("backend mutation was invoked: create user=%q patch user=%q", fake.createUserID, fake.patchUserID)
			}
			if response.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatalf("untrusted origin was allowed: %q", response.Header().Get("Access-Control-Allow-Origin"))
			}
		})
	}
}

func TestCORSAllowsConfiguredOriginAndPreflight(t *testing.T) {
	fake := &fakeBackend{}
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/pieces/",
		strings.NewReader(`{"title":"Prelude"}`),
	)
	request.Header.Set("Origin", testAllowedOrigin)
	request.Header.Set("Content-Type", "application/json")
	response := serve(testRouter(fake, 1024), request)

	if response.Code != http.StatusCreated || fake.createUserID != testUserID {
		t.Fatalf("configured origin request failed: %d %s", response.Code, response.Body.String())
	}
	if response.Header().Get("Access-Control-Allow-Origin") != testAllowedOrigin ||
		response.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("missing CORS permission headers: %v", response.Header())
	}

	preflight := httptest.NewRequest(http.MethodOptions, "/api/pieces/", nil)
	preflight.Header.Set("Origin", testAllowedOrigin)
	preflight.Header.Set("Access-Control-Request-Method", http.MethodPost)
	preflightResponse := serve(testRouter(&fakeBackend{}, 1024), preflight)

	if preflightResponse.Code != http.StatusNoContent ||
		preflightResponse.Header().Get("Access-Control-Allow-Origin") != testAllowedOrigin ||
		!strings.Contains(preflightResponse.Header().Get("Access-Control-Allow-Methods"), http.MethodPost) {
		t.Fatalf("configured-origin preflight failed: %d %v", preflightResponse.Code, preflightResponse.Header())
	}
}

func TestCORSDoesNotAuthorizeMismatchedOriginPreflight(t *testing.T) {
	request := httptest.NewRequest(http.MethodOptions, "/api/pieces/", nil)
	request.Header.Set("Origin", "https://untrusted.example.test")
	request.Header.Set("Access-Control-Request-Method", http.MethodPost)
	response := serve(testRouter(&fakeBackend{}, 1024), request)

	if response.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", response.Code)
	}
	if response.Header().Get("Access-Control-Allow-Origin") != "" ||
		response.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Fatalf("untrusted preflight was authorized: %v", response.Header())
	}
}
