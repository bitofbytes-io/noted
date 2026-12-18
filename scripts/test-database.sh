# Sourced by both database verification scripts.
test_database_command() {
  docker compose -p noted -f compose.local.yml exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U noted -d postgres -c "$1" >/dev/null
}

create_test_database() {
  case "$1" in
    integration|migration) database="noted_${1}_test_$$" ;;
    *) return 1 ;;
  esac
  database_url="postgres://noted:noted@localhost:5434/${database}?sslmode=disable"
  # A name collision must never arm cleanup for an existing database.
  test_database_command "CREATE DATABASE $database"
  trap 'test_database_command "DROP DATABASE $database WITH (FORCE)"' EXIT
  trap 'exit 1' INT TERM
}
