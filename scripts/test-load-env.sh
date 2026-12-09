#!/bin/sh
# Database-free regression test for scripts/load-env.sh. Each case writes a
# .env in a scratch directory, sources the loader in a clean shell and checks
# both the loader's exit status and the environment a child process receives.
set -eu

loader=$(cd "$(dirname "$0")" && pwd)/load-env.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT INT TERM
failures=0

# child_env <var> [VAR=value ...]: print var as seen by a child process after
# the loader runs in $work, with the extra variables exported beforehand. The
# loader's exit status is written to $work/status for check_env to read.
child_env() {
  var=$1
  shift
  rm -f "$work/status"
  (
    cd "$work"
    # Some shells exit on a failing sourced script even inside if; observe the status instead.
    set +e
    # Start from a known state even when the caller exports these variables.
    unset DATABASE_URL DB_HOST FOO GOOD A B C D E F
    for assignment in "$@"; do
      export "$assignment"
    done
    . "$loader"
    echo "$?" >"$work/status"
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

# check_env <name> <want> <var> [VAR=value ...]: the loader must succeed and the
# child must see <want> for <var>. check_env_status takes the expected loader
# exit status first.
check_env_status() {
  case_status=$1
  case_name=$2
  case_want=$3
  shift 3
  case_got=$(child_env "$@")
  case_got_status=$(cat "$work/status" 2>/dev/null || echo "<none>")
  check "$case_name (loader status)" "$case_status" "$case_got_status"
  check "$case_name" "$case_want" "$case_got"
}
check_env() {
  check_env_status 0 "$@"
}

rm -f "$work/.env"
check_env "missing .env is a no-op" "<unset>" FOO
check_env "missing .env keeps exported value" "kept" FOO FOO=kept

url='postgres://u:p@localhost:5434/noted?sslmode=disable&application_name=noted'
printf 'DATABASE_URL=%s\n' "$url" >"$work/.env"
check_env "unquoted URL with & is kept intact" "$url" DATABASE_URL

# Expansion follows godotenv v1.5.1: names are [A-Z0-9_]+, only earlier .env
# entries resolve (never the shell environment), nothing is evaluated.
printf 'FOO=$HOME/$UNSET_VAR_X `id` $(id)\n' >"$work/.env"
check_env 'shell commands are not evaluated; unknown names expand to empty' \
  '/ `id` $(id)' FOO

cat >"$work/.env" <<'DOTENV'
DB_HOST=localhost:5434
DATABASE_URL=postgres://u:p@${DB_HOST}/noted?sslmode=disable&application_name=noted
A=postgres://$DB_HOST/noted
B="postgres://${DB_HOST}/noted" # note
C='postgres://${DB_HOST}/noted'
D=a\$DB_HOST-"$DB_HOST"
E="a\$DB_HOST-\${DB_HOST}"
F=x${NOPE}y$NOPE
DOTENV
check_env 'unquoted ${VAR} reference is expanded' \
  'postgres://u:p@localhost:5434/noted?sslmode=disable&application_name=noted' DATABASE_URL
check_env 'unquoted $VAR reference is expanded' 'postgres://localhost:5434/noted' A
check_env 'double quoted ${VAR} reference is expanded' 'postgres://localhost:5434/noted' B
check_env 'single quoted value is not expanded' 'postgres://${DB_HOST}/noted' C
check_env 'unquoted backslash-dollar stays literal' 'a$DB_HOST-"localhost:5434"' D
check_env 'double quoted backslash-dollar stays literal' 'a$DB_HOST-${DB_HOST}' E
check_env 'unknown reference expands to empty' 'xy' F

cat >"$work/.env" <<'DOTENV'
DB_HOST=from-env-file
A=$DB_HOST
DOTENV
check_env 'references use the .env value, not the shell environment' \
  'from-env-file' A DB_HOST=from-shell
check_env 'exported variable still wins over the .env entry it came from' \
  'from-shell' DB_HOST DB_HOST=from-shell

cat >"$work/.env" <<'DOTENV'
A=$B-first
B=later
C=$B
B=again
D=$B
DOTENV
check_env 'forward reference expands to empty' '-first' A
check_env 'reference sees the most recent earlier value' 'again' D

# YAML-style KEY: value lines assign like KEY=value.
cat >"$work/.env" <<'DOTENV'
DB_HOST: localhost:5434
DATABASE_URL: postgres://u:p@${DB_HOST}/noted?sslmode=disable
A:"quoted # kept" # note
B   :   plain value
export C: exported
D: a=b
E=a:b
DOTENV
check_env 'colon form assigns' 'postgres://u:p@localhost:5434/noted?sslmode=disable' DATABASE_URL
check_env 'colon form with quoted value' 'quoted # kept' A
check_env 'colon form with spaces around the colon' 'plain value' B
check_env 'colon form after export' 'exported' C
check_env 'equals sign after a colon belongs to the value' 'a=b' D
check_env 'colon after an equals sign belongs to the value' 'a:b' E

printf 'DATABASE_URL=from-env-file\n' >"$work/.env"
check_env "exported variable wins over .env" "explicit" DATABASE_URL DATABASE_URL=explicit
check_env "exported empty variable wins over .env" "" DATABASE_URL DATABASE_URL=

printf '   DATABASE_URL=indented\n\texport  FOO=tabbed\n' >"$work/.env"
check_env "indented assignment" "indented" DATABASE_URL
check_env "indented export with extra spaces" "tabbed" FOO

cat >"$work/.env" <<'DOTENV'
A="quoted value" # note
B='single quoted'   # note
C="a # b"
DOTENV
check_env "double quoted value with inline comment" "quoted value" A
check_env "single quoted value with inline comment" "single quoted" B
check_env "hash inside quotes is kept" "a # b" C

cat >"$work/.env" <<'DOTENV'
A=plain value # trailing
B=#notvalue
C=a#b
DOTENV
printf 'D=trail  \t \n' >>"$work/.env"
check_env "unquoted inline comment" "plain value" A
check_env "empty value before comment" "" B
check_env "hash without leading space is kept" "a#b" C
check_env "trailing whitespace is trimmed" "trail" D

printf '# comment\n\nnot an assignment\n1BAD=x\nBAD-KEY=x\nBAD KEY=x\nGOOD=ok  \t\r\n' >"$work/.env"
check_env "comments and malformed lines are skipped" "ok" GOOD
check_env "key starting with a digit is not exported" "<unset>" 1BAD
check_env "key with a dash is not exported" "<unset>" BAD-KEY
check_env "key with a space is not exported" "<unset>" 'BAD KEY'

printf 'A=first\nA=second' >"$work/.env"
check_env "duplicate key takes last value, no trailing newline" "second" A

# Escaped quotes must not end a double-quoted value early.
cat >"$work/.env" <<'DOTENV'
A="pa\"ss\"word" # note
B="back\\slash"
C="tail\\"
D="keep\nother"
DOTENV
check_env 'escaped double quotes are kept' 'pa"ss"word' A
check_env 'escaped backslash is unescaped' 'back\slash' B
check_env 'escaped backslash before closing quote' 'tail\' C
check_env 'other backslash sequences are literal' 'keep\nother' D
cat >"$work/.env" <<'DOTENV'
A='it\"s'
DOTENV
check_env 'single quotes keep backslashes literally' 'it\"s' A
cat >"$work/.env" <<'DOTENV'
A="unterminated\" value
DOTENV
check_env 'unterminated double quote is treated as unquoted' '"unterminated\" value' A

# loader_status prints "ok" when the loader returns zero, otherwise "failed".
# $work/ran records whether a command chained with && would have launched.
loader_status() {
  rm -f "$work/ran"
  (
    cd "$work"
    # Some shells exit on a failing sourced script even inside if; observe the status instead.
    set +e
    unset DATABASE_URL
    if . "$loader" 2>/dev/null && echo ran >"$work/ran"; then echo ok; else echo failed; fi
  )
}
launched() {
  if [ -e "$work/ran" ]; then echo yes; else echo no; fi
}

rm -rf "$work/.env"
check "missing .env returns success" "ok" "$(loader_status)"

mkdir "$work/.env"
check ".env that is a directory fails the load" "failed" "$(loader_status)"
check "failed load does not run the chained command" "no" "$(launched)"
rmdir "$work/.env"

ln -s "$work/does-not-exist" "$work/.env"
check "dangling .env symlink fails the load" "failed" "$(loader_status)"
rm -f "$work/.env"

# chmod 000 does not stop root, so only check it for other users.
if [ "$(id -u)" -ne 0 ]; then
  printf 'DATABASE_URL=from-env-file\n' >"$work/.env"
  chmod 000 "$work/.env"
  check "unreadable .env fails the load" "failed" "$(loader_status)"
  check_env_status 1 "unreadable .env exports nothing" "<unset>" DATABASE_URL 2>/dev/null
  rm -f "$work/.env"
fi

if [ "$failures" -ne 0 ]; then
  echo "$failures load-env check(s) failed" >&2
  exit 1
fi
