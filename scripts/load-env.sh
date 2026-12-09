# Sourced by the Makefile (`. ./scripts/load-env.sh`) to export KEY=VALUE pairs
# from ./.env without executing them as shell code, so values such as an
# unquoted DATABASE_URL containing `&` load intact. Values are taken literally
# (no $VAR expansion). A missing .env is a no-op. Like the godotenv loader it
# replaces, variables already exported in the shell win over .env; a key that
# repeats inside .env takes its last value. Leading whitespace, an `export `
# prefix, quoted values and trailing ` #` comments are accepted.
if [ -f .env ]; then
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
    case $noted_env_value in
      \"*\"*)
        noted_env_value=${noted_env_value#\"}
        noted_env_value=${noted_env_value%%\"*}
        ;;
      \'*\'*)
        noted_env_value=${noted_env_value#\'}
        noted_env_value=${noted_env_value%%\'*}
        ;;
      *)
        case $noted_env_value in
          '#'*) noted_env_value= ;;
          *[[:space:]]'#'*) noted_env_value=${noted_env_value%%[[:space:]]'#'*} ;;
        esac
        noted_env_value=${noted_env_value%"${noted_env_value##*[![:space:]]}"}
        ;;
    esac
    export "$noted_env_key=$noted_env_value"
    noted_env_set="$noted_env_set$noted_env_key "
  done < .env
  unset noted_env_cr noted_env_set noted_env_line noted_env_key noted_env_value
fi
