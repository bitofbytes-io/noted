# Sourced by the Makefile (`. ./scripts/load-env.sh`) to export KEY=VALUE pairs
# from ./.env without executing them as shell code, so values such as an
# unquoted DATABASE_URL containing `&` load intact. Values are taken literally
# (no $VAR expansion). A missing .env is a no-op. Like the godotenv loader it
# replaces, variables already exported in the shell win over .env; a key that
# repeats inside .env takes its last value. Leading whitespace, an `export `
# prefix, quoted values and trailing ` #` comments are accepted. Inside double
# quotes a backslash escapes `"` and `\`; single quotes are literal.
# A .env that exists but cannot be read as a file makes the loader print a
# message on stderr and return non-zero, so callers must stop with `&&`.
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
    case $noted_env_line in *=*) ;; *) continue ;; esac
    noted_env_key=${noted_env_line%%=*}
    noted_env_key=${noted_env_key%"${noted_env_key##*[![:space:]]}"}
    case $noted_env_key in
      '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;;
    esac
    case $noted_env_set in
      *" $noted_env_key "*) ;;
      *)
        # Not set by an earlier .env line: keep a value exported in the shell.
        if printenv "$noted_env_key" >/dev/null 2>&1; then
          continue
        fi
        ;;
    esac
    noted_env_value=${noted_env_line#*=}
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
              noted_env_quoted=1
              break
              ;;
            *) noted_env_out=$noted_env_out$noted_env_char ;;
          esac
        done
        if [ -n "$noted_env_quoted" ]; then
          noted_env_value=$noted_env_out
        fi
        ;;
      \'*\'*)
        noted_env_value=${noted_env_value#\'}
        noted_env_value=${noted_env_value%%\'*}
        noted_env_quoted=1
        ;;
    esac
    if [ -z "$noted_env_quoted" ]; then
      case $noted_env_value in
        '#'*) noted_env_value= ;;
        *[[:space:]]'#'*) noted_env_value=${noted_env_value%%[[:space:]]'#'*} ;;
      esac
      noted_env_value=${noted_env_value%"${noted_env_value##*[![:space:]]}"}
    fi
    export "$noted_env_key=$noted_env_value"
    noted_env_set="$noted_env_set$noted_env_key "
  done < .env || noted_env_status=1
  unset noted_env_cr noted_env_set noted_env_line noted_env_key noted_env_value \
    noted_env_quoted noted_env_rest noted_env_out noted_env_char noted_env_next
fi
if [ "$noted_env_status" -ne 0 ]; then
  unset noted_env_status
  return 1
fi
unset noted_env_status
