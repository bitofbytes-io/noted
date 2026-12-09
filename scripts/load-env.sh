# Sourced by the Makefile (`. ./scripts/load-env.sh`) to export KEY=VALUE pairs
# from ./.env without executing them as shell code, so values such as an
# unquoted DATABASE_URL containing `&` load intact. It follows the parsing rules
# of godotenv v1.5.1, which the Go binaries used before they stopped reading
# .env: `KEY=value` and the YAML-style `KEY: value` both assign, and unquoted
# and double-quoted values expand `$VAR` and `${VAR}` (names are [A-Z0-9_]+)
# against earlier entries of the same file only, never the shell environment;
# an unknown name becomes empty and `\$` stays a literal `$`. Nothing is
# evaluated: `$(...)` and backticks are kept as text. Single-quoted values are
# literal. A missing .env is a no-op. Like godotenv, variables already exported
# in the shell win over .env; a key that repeats inside .env takes its last
# value. Leading whitespace, an `export ` prefix, quoted values and trailing
# ` #` comments are accepted. Inside double quotes a backslash escapes `"` and
# `\`. A .env that exists but cannot be read as a file makes the loader print a
# message on stderr and return non-zero, so callers must stop with `&&`.

# noted_env_expand <text>: set noted_env_value to <text> with $VAR / ${VAR}
# replaced by the earlier .env entry of that name (kept in noted_env_v_NAME)
# and `\$` replaced by `$`. Only [A-Z0-9_] names ever reach eval.
noted_env_expand() {
  noted_env_in=$1
  noted_env_value=
  while [ -n "$noted_env_in" ]; do
    case $noted_env_in in
      '\$'*)
        noted_env_value=$noted_env_value'$'
        noted_env_in=${noted_env_in#??}
        ;;
      '$'*)
        noted_env_ref=${noted_env_in#?}
        case $noted_env_ref in '('*) noted_env_ref=${noted_env_ref#?} ;; esac
        case $noted_env_ref in '{'*) noted_env_ref=${noted_env_ref#?} ;; esac
        noted_env_tail=${noted_env_ref#"${noted_env_ref%%[!A-Z0-9_]*}"}
        noted_env_name=${noted_env_ref%"$noted_env_tail"}
        if [ -z "$noted_env_name" ]; then
          noted_env_value=$noted_env_value'$'
          noted_env_in=${noted_env_in#?}
        else
          eval "noted_env_ref=\${noted_env_v_$noted_env_name-}"
          noted_env_value=$noted_env_value$noted_env_ref
          case $noted_env_tail in '}'*) noted_env_tail=${noted_env_tail#?} ;; esac
          noted_env_in=$noted_env_tail
        fi
        ;;
      *)
        noted_env_ref=${noted_env_in%"${noted_env_in#?}"}
        noted_env_value=$noted_env_value$noted_env_ref
        noted_env_in=${noted_env_in#?}
        ;;
    esac
  done
}

noted_env_status=0
if [ -e .env ] || [ -L .env ]; then
  if [ ! -f .env ] || [ ! -r .env ]; then
    echo "load-env: cannot read .env" >&2
    noted_env_status=1
  fi
fi
if [ "$noted_env_status" -eq 0 ] && [ -f .env ]; then
  noted_env_cr=$(printf '\r')
  noted_env_set=' '
  noted_env_all=
  while IFS= read -r noted_env_line || [ -n "$noted_env_line" ]; do
    noted_env_line=${noted_env_line%"$noted_env_cr"}
    noted_env_line=${noted_env_line#"${noted_env_line%%[![:space:]]*}"}
    case $noted_env_line in
      '' | '#'*) continue ;;
      export[[:space:]]*)
        noted_env_line=${noted_env_line#export}
        noted_env_line=${noted_env_line#"${noted_env_line%%[![:space:]]*}"}
        ;;
    esac
    case $noted_env_line in *=* | *:*) ;; *) continue ;; esac
    # The key ends at the first `=` or `:`, whichever comes first.
    noted_env_raw=${noted_env_line%%=*}
    noted_env_alt=${noted_env_line%%:*}
    if [ "${#noted_env_alt}" -lt "${#noted_env_raw}" ]; then
      noted_env_raw=$noted_env_alt
    fi
    noted_env_key=${noted_env_raw%"${noted_env_raw##*[![:space:]]}"}
    case $noted_env_key in
      '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;;
    esac
    noted_env_value=${noted_env_line#"$noted_env_raw"}
    noted_env_value=${noted_env_value#?}
    noted_env_value=${noted_env_value#"${noted_env_value%%[![:space:]]*}"}
    noted_env_quoted=
    case $noted_env_value in
      \"*)
        # Scan for the closing quote, skipping escaped characters. Without
        # one the value is treated as unquoted.
        noted_env_rest=${noted_env_value#\"}
        noted_env_out=
        while [ -n "$noted_env_rest" ]; do
          noted_env_char=${noted_env_rest%"${noted_env_rest#?}"}
          noted_env_rest=${noted_env_rest#?}
          case $noted_env_char in
            \\)
              noted_env_next=${noted_env_rest%"${noted_env_rest#?}"}
              case $noted_env_next in
                '"' | \\)
                  noted_env_out=$noted_env_out$noted_env_next
                  noted_env_rest=${noted_env_rest#?}
                  ;;
                *) noted_env_out=$noted_env_out$noted_env_char ;;
              esac
              ;;
            '"')
              noted_env_quoted=double
              break
              ;;
            *) noted_env_out=$noted_env_out$noted_env_char ;;
          esac
        done
        if [ -n "$noted_env_quoted" ]; then
          noted_env_expand "$noted_env_out"
        fi
        ;;
      \'*\'*)
        noted_env_value=${noted_env_value#\'}
        noted_env_value=${noted_env_value%%\'*}
        noted_env_quoted=single
        ;;
    esac
    if [ -z "$noted_env_quoted" ]; then
      case $noted_env_value in
        '#'*) noted_env_value= ;;
        *[[:space:]]'#'*) noted_env_value=${noted_env_value%%[[:space:]]'#'*} ;;
      esac
      noted_env_value=${noted_env_value%"${noted_env_value##*[![:space:]]}"}
      noted_env_expand "$noted_env_value"
    fi
    # Later references see every .env entry, including ones the shell overrides.
    eval "noted_env_v_$noted_env_key=\$noted_env_value"
    noted_env_all="$noted_env_all$noted_env_key "
    case $noted_env_set in
      *" $noted_env_key "*) ;;
      *)
        # Not set by an earlier .env line: keep a value exported in the shell.
        if printenv "$noted_env_key" >/dev/null 2>&1; then
          continue
        fi
        ;;
    esac
    export "$noted_env_key=$noted_env_value"
    noted_env_set="$noted_env_set$noted_env_key "
  done < .env || noted_env_status=1
  for noted_env_k in $noted_env_all; do
    unset "noted_env_v_$noted_env_k"
  done
  unset noted_env_cr noted_env_set noted_env_all noted_env_k noted_env_line \
    noted_env_raw noted_env_alt noted_env_key noted_env_value noted_env_quoted \
    noted_env_rest noted_env_out noted_env_char noted_env_next noted_env_in \
    noted_env_ref noted_env_tail noted_env_name
fi
unset -f noted_env_expand
if [ "$noted_env_status" -ne 0 ]; then
  unset noted_env_status
  return 1
fi
unset noted_env_status
