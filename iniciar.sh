#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "O Node.js nao foi encontrado. Instale em https://nodejs.org (versao LTS)."
  exit 1
fi
exec node scripts/cli.js start "$@"
