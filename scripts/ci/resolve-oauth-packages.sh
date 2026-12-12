#!/usr/bin/env bash
# Fetch the pinned OAuth package dependencies before the warning-gated build.
# Every attempt keeps the warning gate. When the network drops, SwiftPM warns that it
# skipped its cache; that attempt fails and one fresh attempt follows. The build then
# uses only these pins, so a network blip cannot reach the compile warning gate.
set -uo pipefail

if [[ $# -ne 2 ]]; then
  printf 'Usage: %s <scratch-path> <log-directory>\n' "$0" >&2
  exit 2
fi

scratch="$1"
logs="$2"

attempt() {
  scripts/ci/run-command.sh "$1" "$logs/$1.log" -- node scripts/ci/fail-on-warning.mjs -- \
    swift package --package-path packages/provider-openai --scratch-path "$scratch" \
    --force-resolved-versions resolve
}

attempt oauth-package-resolve && exit 0
printf 'Retrying oauth-package-resolve once in a fresh scratch path\n' >&2
rm -rf "$scratch"
attempt oauth-package-resolve-retry
