#!/bin/sh
set -eu

. ./scripts/test-database.sh
create_test_database integration

DATABASE_URL="$database_url" go run ./cmd/migrate
NOTED_TEST_DATABASE_URL="$database_url" \
  go test -race ./internal/... -run TestIntegration -count=1
