#!/usr/bin/env bash
# Fetch the pinned OAuth package dependencies before the warning-gated build.
# Every attempt keeps the warning gate. Retry only the observed transient SwiftPM
# cache/network failure; a pin error or cancellation must not start new work.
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

attempt oauth-package-resolve
status=$?
if (( status == 0 || status >= 128 )); then exit "$status"; fi

# Require both SwiftPM's cache warning and Git's transport cause. A broken
# pin file takes precedence, including when an earlier repository also timed out.
first_log="$logs/oauth-package-resolve.log"
if [[ ! -r "$first_log" ]] \
  || grep -Eiq '^[[:space:]]*(error|fatal):.*Package\.resolved' "$first_log" \
  || ! grep -Eq "^warning: .*skipping cache due to an error: Failed to clone repository " "$first_log" \
  || ! grep -Eiq '^[[:space:]]*fatal:.*(Failed to connect to .* port [0-9]+|Could not resolve host:|Connection timed out|Operation timed out)' "$first_log"; then
  exit "$status"
fi

printf 'Retrying oauth-package-resolve once in a fresh scratch path\n' >&2
rm -rf -- "$scratch" || exit "$status"
attempt oauth-package-resolve-retry
