SHELL := /bin/sh
COMPOSE := docker compose -p noted -f compose.local.yml
GOLANGCI_LINT_VERSION := v2.15.0

REGISTRY ?= registry.tail209cfc.ts.net
API_IMAGE_REPO ?= noted-api
UI_IMAGE_REPO ?= noted-ui
PLATFORMS ?= linux/arm64/v8

# The binaries do not read .env; targets that run them load it here. The script parses
# KEY=VALUE lines without executing them as shell code. A missing .env is a no-op; an
# unreadable one fails the recipe, so Go never starts with a half-loaded environment.
LOAD_ENV := . ./scripts/load-env.sh

.PHONY: setup db-up db-down db-reset migrate api-run web-start local test test-api test-env-loader test-web test-integration test-migrations test-ui-container-mime lint lint-api build clean configure-image ensure-image-tag docker-build docker-build-api docker-build-ui docker-buildx docker-buildx-api docker-buildx-ui

configure-image:
	$(eval SHORT_SHA := $(shell git rev-parse --short=7 HEAD 2>/dev/null))
	$(eval REVISION ?= $(shell git rev-parse HEAD 2>/dev/null))
	$(eval IMAGE_TAG ?= $(if $(SHORT_SHA),$(SHORT_SHA),dev))
	$(eval VERSION ?= $(IMAGE_TAG))
	$(eval SOURCE_URL ?= https://github.com/bitofbytes-io/noted)
	$(eval API_IMAGE := $(REGISTRY)/$(API_IMAGE_REPO):$(IMAGE_TAG))
	$(eval UI_IMAGE := $(REGISTRY)/$(UI_IMAGE_REPO):$(IMAGE_TAG))
	@true

ensure-image-tag: configure-image
	@test -n "$(strip $(SHORT_SHA))" || (echo "Unable to determine git short SHA for image tagging." >&2; exit 1)

setup:
	mkdir -p .local/noted-assets/objects .local/noted-assets/temporary
	test -f .env || cp .env.example .env
	go mod download
	cd web && npm ci

db-up:
	$(COMPOSE) up -d --wait postgres

db-down:
	$(COMPOSE) down

# This removes only the dedicated noted Compose volume.
db-reset:
	$(COMPOSE) down --volumes
	$(MAKE) db-up migrate

migrate:
	@$(LOAD_ENV) && \
		go run ./cmd/migrate

api-run:
	@$(LOAD_ENV) && \
		go run ./cmd/api

docker-build-api: configure-image
	docker build \
		-f Docker/Dockerfile.api \
		--build-arg VERSION=$(VERSION) \
		--build-arg REVISION=$(REVISION) \
		--build-arg SOURCE_URL=$(SOURCE_URL) \
		-t $(API_IMAGE) \
		.

docker-build-ui: configure-image
	docker build \
		-f Docker/Dockerfile.ui \
		--build-arg VERSION=$(VERSION) \
		--build-arg REVISION=$(REVISION) \
		--build-arg SOURCE_URL=$(SOURCE_URL) \
		-t $(UI_IMAGE) \
		.

docker-build: docker-build-api docker-build-ui

# CI sets API_METADATA_FILE and UI_METADATA_FILE to read each pushed image digest from buildx's metadata.
docker-buildx-api: ensure-image-tag
	docker buildx build \
		-f Docker/Dockerfile.api \
		--platform=$(PLATFORMS) \
		--build-arg VERSION=$(VERSION) \
		--build-arg REVISION=$(REVISION) \
		--build-arg SOURCE_URL=$(SOURCE_URL) \
		-t $(API_IMAGE) \
		$(if $(API_METADATA_FILE),--metadata-file $(API_METADATA_FILE)) \
		--push \
		.

docker-buildx-ui: ensure-image-tag
	docker buildx build \
		-f Docker/Dockerfile.ui \
		--platform=$(PLATFORMS) \
		--build-arg VERSION=$(VERSION) \
		--build-arg REVISION=$(REVISION) \
		--build-arg SOURCE_URL=$(SOURCE_URL) \
		-t $(UI_IMAGE) \
		$(if $(UI_METADATA_FILE),--metadata-file $(UI_METADATA_FILE)) \
		--push \
		.

docker-buildx: docker-buildx-api docker-buildx-ui

web-start:
	cd web && npm start

local: db-up migrate
	@set -e; \
		$(LOAD_ENV); \
		set -u; \
		go run ./cmd/api & api_pid=$$!; \
		trap 'kill "$$api_pid" 2>/dev/null || true' EXIT INT TERM; \
		cd web && npm start

test: test-api test-web

test-api: test-env-loader
	go test -race ./...

test-env-loader:
	./scripts/test-load-env.sh

test-web:
	cd web && npm test -- --watch=false

test-integration: db-up
	./scripts/run-integration-tests.sh

test-migrations: db-up
	./scripts/verify-migrations.sh

test-ui-container-mime: docker-build-ui
	./scripts/verify-ui-worker-mime.sh $(UI_IMAGE)

lint: lint-api
	cd web && npm run lint

lint-api:
	test -z "$$(gofmt -l cmd internal migrations)"
	go vet ./...
	GOTOOLCHAIN="$$(go env GOVERSION)" go run github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_LINT_VERSION) run ./...

build:
	go build ./...
	cd web && npm run build

clean:
	rm -rf web/dist web/.angular web/test-results
