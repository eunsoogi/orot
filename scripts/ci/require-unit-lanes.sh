#!/usr/bin/env bash
set -euo pipefail

if [[ "${SELECTION_RESULT:-}" != success || "${SELECTION_COMPLETE:-}" != true ]]; then
  printf 'Unit test scope selection did not complete; evidence is invalid.\n' >&2
  exit 1
fi

case "${UNIT_SELECTED:-}" in
  true) expected=success ;;
  false) expected=skipped ;;
  *)
    printf 'Unit test selection must be true or false.\n' >&2
    exit 1
    ;;
esac

# The matrix runs exactly these shards. A complete run needs every one, a selected run at least one.
if [[ "$expected" == success ]]; then
  node scripts/ci/run-mobile-selection.mjs require-shards "${MOBILE_MODE:-}" "${MOBILE_SHARDS:-}"
fi

# The result of the matrix is only a success when each of its shards passed.
for lane in MOBILE_SHARD UNIT_PACKAGES; do
  if [[ "${!lane:-}" != "$expected" ]]; then
    printf 'Unit test lane %s did not report the required %s result.\n' "$lane" "$expected" >&2
    exit 1
  fi
done

printf 'All Unit Test lanes reported their required result (mobile mode: %s).\n' "${MOBILE_MODE:-none}"
