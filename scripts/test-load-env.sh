#!/bin/sh
# Database-free regression test for scripts/load-env.sh. Each case writes a
# .env in a scratch directory, sources the loader in a clean shell and checks
# the environment a child process receives.
set -eu

loader=$(cd "$(dirname "$0")" && pwd)/load-env.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT INT TERM
failures=0

# child_env <var> [VAR=value ...]: print var as seen by a child process after
# the loader runs in $work, with the extra variables exported beforehand.
child_env() {
  var=$1
  shift
  (
    cd "$work"
    # Start from a known state even when the caller exports these variables.
    unset DATABASE_URL FOO GOOD A B C D
    for assignment in "$@"; do
      export "$assignment"
    done
    . "$loader"
    sh -c 'printenv "$1" || echo "<unset>"' sh "$var"
  )
}

check() {
  name=$1
  want=$2
  got=$3
  if [ "$got" = "$want" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name: want [$want], got [$got]"
    failures=$((failures + 1))
  fi
}

rm -f "$work/.env"
check "missing .env is a no-op" "<unset>" "$(child_env FOO)"
check "missing .env keeps exported value" "kept" "$(child_env FOO FOO=kept)"

url='postgres://u:p@localhost:5434/noted?sslmode=disable&application_name=noted'
printf 'DATABASE_URL=%s\n' "$url" >"$work/.env"
check "unquoted URL with & is kept intact" "$url" "$(child_env DATABASE_URL)"

printf 'FOO=$HOME/$UNSET_VAR_X `id` $(id)\n' >"$work/.env"
check 'literal $VAR is not expanded' '$HOME/$UNSET_VAR_X `id` $(id)' "$(child_env FOO)"

printf 'DATABASE_URL=from-env-file\n' >"$work/.env"
check "exported variable wins over .env" "explicit" \
  "$(child_env DATABASE_URL DATABASE_URL=explicit)"
check "exported empty variable wins over .env" "" \
  "$(child_env DATABASE_URL DATABASE_URL=)"

printf '   DATABASE_URL=indented\n\texport  FOO=tabbed\n' >"$work/.env"
check "indented assignment" "indented" "$(child_env DATABASE_URL)"
check "indented export with extra spaces" "tabbed" "$(child_env FOO)"

cat >"$work/.env" <<'DOTENV'
A="quoted value" # note
B='single quoted'   # note
C="a # b"
DOTENV
check "double quoted value with inline comment" "quoted value" "$(child_env A)"
check "single quoted value with inline comment" "single quoted" "$(child_env B)"
check "hash inside quotes is kept" "a # b" "$(child_env C)"

cat >"$work/.env" <<'DOTENV'
A=plain value # trailing
B=#notvalue
C=a#b
D=trail
DOTENV
check "unquoted inline comment" "plain value" "$(child_env A)"
check "empty value before comment" "" "$(child_env B)"
check "hash without leading space is kept" "a#b" "$(child_env C)"
check "trailing whitespace is trimmed" "trail" "$(child_env D)"

printf '# comment\n\nnot an assignment\n1BAD=x\nBAD-KEY=x\nGOOD=ok\r\n' >"$work/.env"
check "comments and malformed lines are skipped" "ok" "$(child_env GOOD)"

printf 'A=first\nA=second' >"$work/.env"
check "duplicate key takes last value, no trailing newline" "second" "$(child_env A)"

if [ "$failures" -ne 0 ]; then
  echo "$failures load-env check(s) failed" >&2
  exit 1
fi
