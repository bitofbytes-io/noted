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
    # Some shells exit on a failing sourced script even inside if; observe the status instead.
    set +e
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
DOTENV
printf 'D=trail  \t \n' >>"$work/.env"
check "unquoted inline comment" "plain value" "$(child_env A)"
check "empty value before comment" "" "$(child_env B)"
check "hash without leading space is kept" "a#b" "$(child_env C)"
check "trailing whitespace is trimmed" "trail" "$(child_env D)"

printf '# comment\n\nnot an assignment\n1BAD=x\nBAD-KEY=x\nBAD KEY=x\nGOOD=ok  \t\r\n' >"$work/.env"
check "comments and malformed lines are skipped" "ok" "$(child_env GOOD)"
check "key starting with a digit is not exported" "<unset>" "$(child_env 1BAD)"
check "key with a dash is not exported" "<unset>" "$(child_env BAD-KEY)"
check "key with a space is not exported" "<unset>" "$(child_env 'BAD KEY')"

printf 'A=first\nA=second' >"$work/.env"
check "duplicate key takes last value, no trailing newline" "second" "$(child_env A)"

# Escaped quotes must not end a double-quoted value early.
cat >"$work/.env" <<'DOTENV'
A="pa\"ss\"word" # note
B="back\\slash"
C="tail\\"
D="keep\nother"
DOTENV
check 'escaped double quotes are kept' 'pa"ss"word' "$(child_env A)"
check 'escaped backslash is unescaped' 'back\slash' "$(child_env B)"
check 'escaped backslash before closing quote' 'tail\' "$(child_env C)"
check 'other backslash sequences are literal' 'keep\nother' "$(child_env D)"
cat >"$work/.env" <<'DOTENV'
A='it\"s'
DOTENV
check 'single quotes keep backslashes literally' 'it\"s' "$(child_env A)"
cat >"$work/.env" <<'DOTENV'
A="unterminated\" value
DOTENV
check 'unterminated double quote is treated as unquoted' '"unterminated\" value' "$(child_env A)"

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
  check "unreadable .env exports nothing" "<unset>" "$(child_env DATABASE_URL 2>/dev/null)"
  rm -f "$work/.env"
fi

if [ "$failures" -ne 0 ]; then
  echo "$failures load-env check(s) failed" >&2
  exit 1
fi
