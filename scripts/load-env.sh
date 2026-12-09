# Sourced by the Makefile (`. ./scripts/load-env.sh`) to export KEY=VALUE pairs
# from ./.env without executing them as shell code, so values such as an
# unquoted DATABASE_URL containing `&` load intact. Values are taken literally
# (no $VAR expansion). A missing .env is a no-op. Values in .env override
# variables already exported in the shell.
if [ -f .env ]; then
  noted_env_cr=$(printf '\r')
  while IFS= read -r noted_env_line || [ -n "$noted_env_line" ]; do
    noted_env_line=${noted_env_line%"$noted_env_cr"}
    case $noted_env_line in
      '' | [[:space:]]* | '#'*) continue ;;
    esac
    noted_env_line=${noted_env_line#export }
    case $noted_env_line in *=*) ;; *) continue ;; esac
    noted_env_key=${noted_env_line%%=*}
    case $noted_env_key in
      '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;;
    esac
    noted_env_value=${noted_env_line#*=}
    case $noted_env_value in
      \"*\")
        noted_env_value=${noted_env_value#\"}
        noted_env_value=${noted_env_value%\"}
        ;;
      \'*\')
        noted_env_value=${noted_env_value#\'}
        noted_env_value=${noted_env_value%\'}
        ;;
      *' #'*)
        noted_env_value=${noted_env_value%%' #'*}
        ;;
    esac
    export "$noted_env_key=$noted_env_value"
  done < .env
  unset noted_env_cr noted_env_line noted_env_key noted_env_value
fi
