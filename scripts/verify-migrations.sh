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

# Migration versions are the up filenames without their suffix, as Migrate
# records them.
expected_versions=$(for file in migrations/*.up.sql; do
  basename "$file" .up.sql
done | LC_ALL=C sort)
expected_count=$(printf '%s\n' "$expected_versions" | wc -l | tr -d ' ')

# verify_applied checks that exactly the embedded migrations are recorded as
# applied.
verify_applied() {
  applied=$(psql_database "SELECT version FROM schema_migrations ORDER BY version COLLATE \"C\"")
  if [ "$applied" != "$expected_versions" ]; then
    printf 'expected applied migrations %s:\n%s\nfound:\n%s\n' \
      "$1" "$expected_versions" "$applied" >&2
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

# Migration 000002 refuses to cross the ownership boundary while pieces exist,
# in both directions.
ownership_version=000002_users_and_ownership
i=0
while [ "$i" -lt "$expected_count" ] &&
  [ "$(psql_database "SELECT max(version) FROM schema_migrations")" != "$ownership_version" ]; do
  DATABASE_URL="$database_url" go run ./cmd/migrate down
  i=$((i + 1))
done
if [ "$(psql_database "SELECT max(version) FROM schema_migrations")" != "$ownership_version" ]; then
  printf 'could not roll back to %s\n' "$ownership_version" >&2
  exit 1
fi

psql_database "INSERT INTO users (id, email, display_name, auth_provider)
  VALUES ('db53bb2a-b720-407a-8941-cd4459f69e79', 'owner@example.test', 'Owner', 'development');
  INSERT INTO pieces (id, user_id, title)
  VALUES ('4f607127-fb97-4b22-90f5-1b9bec77b739', 'db53bb2a-b720-407a-8941-cd4459f69e79', 'Owned piece')" >/dev/null

if output=$(DATABASE_URL="$database_url" go run ./cmd/migrate down 2>&1); then
  echo "ownership rollback unexpectedly succeeded with owned pieces present" >&2
  exit 1
fi
case "$output" in
  *"cannot remove user ownership while pieces exist"*) ;;
  *)
    printf 'ownership rollback failed for the wrong reason:\n%s\n' "$output" >&2
    exit 1
    ;;
esac
if [ "$(psql_database "SELECT max(version) FROM schema_migrations")" != "$ownership_version" ]; then
  echo "refused ownership rollback still changed the recorded migrations" >&2
  exit 1
fi

psql_database "DELETE FROM pieces; DELETE FROM users" >/dev/null
DATABASE_URL="$database_url" go run ./cmd/migrate down

psql_database "INSERT INTO pieces (id, title)
  VALUES ('4f607127-fb97-4b22-90f5-1b9bec77b739', 'Unowned piece')" >/dev/null

if output=$(DATABASE_URL="$database_url" go run ./cmd/migrate 2>&1); then
  echo "ownership migration unexpectedly succeeded with unowned pieces present" >&2
  exit 1
fi
case "$output" in
  *"cannot add user ownership while pieces exist"*) ;;
  *)
    printf 'ownership migration failed for the wrong reason:\n%s\n' "$output" >&2
    exit 1
    ;;
esac
if [ "$(psql_database "SELECT max(version) FROM schema_migrations")" != "000001_binder" ]; then
  echo "refused ownership migration still changed the recorded migrations" >&2
  exit 1
fi

psql_database "DELETE FROM pieces" >/dev/null
DATABASE_URL="$database_url" go run ./cmd/migrate
verify_applied "after the ownership guard checks"
