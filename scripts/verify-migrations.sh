#!/bin/sh
set -eu

project=noted
compose_file=compose.local.yml
database="noted_migration_test_$$"
database_url="postgres://noted:noted@localhost:5434/${database}?sslmode=disable"

psql_database() {
  docker compose -p "$project" -f "$compose_file" exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U noted -d "$database" -Atc "$1"
}

cleanup() {
  docker compose -p "$project" -f "$compose_file" exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U noted -d postgres \
    -c "DROP DATABASE IF EXISTS \"$database\" WITH (FORCE)" >/dev/null
}
trap cleanup EXIT INT TERM

docker compose -p "$project" -f "$compose_file" exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U noted -d postgres \
  -c "CREATE DATABASE \"$database\"" >/dev/null

expected_count=$(ls migrations/*.up.sql | wc -l | tr -d ' ')

# verify_applied checks that every embedded migration is recorded as applied.
verify_applied() {
  applied=$(psql_database "SELECT count(*) FROM schema_migrations")
  if [ "$applied" != "$expected_count" ]; then
    printf 'expected %s applied migrations %s, found %s\n' \
      "$expected_count" "$1" "$applied" >&2
    exit 1
  fi
}

DATABASE_URL="$database_url" go run ./cmd/migrate
verify_applied "after the first up"

# Re-running up on a fully migrated database is a no-op.
DATABASE_URL="$database_url" go run ./cmd/migrate
verify_applied "after a repeated up"

# Roll back one migration at a time until none are left.
i=0
while [ "$i" -lt "$expected_count" ]; do
  DATABASE_URL="$database_url" go run ./cmd/migrate down
  i=$((i + 1))
done

remaining=$(psql_database "SELECT count(*) FROM schema_migrations")
if [ "$remaining" != "0" ]; then
  printf 'expected no applied migrations after rolling back, found %s\n' "$remaining" >&2
  exit 1
fi

tables=$(psql_database "SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public' ORDER BY table_name")
if [ "$tables" != "schema_migrations" ]; then
  printf 'rollback left tables behind:\n%s\n' "$tables" >&2
  exit 1
fi

DATABASE_URL="$database_url" go run ./cmd/migrate
verify_applied "after re-applying"
