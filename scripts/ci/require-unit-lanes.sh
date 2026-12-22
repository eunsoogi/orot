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

# A selected mobile run uses one job, so its other two shards must be skipped, not lost.
other_shards="$expected"
if [[ "$expected" == success ]]; then
  case "${MOBILE_MODE:-}" in
    full) ;;
    selected) other_shards=skipped ;;
    *)
      printf 'Mobile test mode must be full or selected.\n' >&2
      exit 1
      ;;
  esac
fi

for lane in MOBILE_SHARD_1 MOBILE_SHARD_2 MOBILE_SHARD_3 UNIT_PACKAGES; do
  required="$expected"
  case "$lane" in MOBILE_SHARD_2 | MOBILE_SHARD_3) required="$other_shards" ;; esac
  if [[ "${!lane:-}" != "$required" ]]; then
    printf 'Unit test lane %s did not report the required %s result.\n' "$lane" "$required" >&2
    exit 1
  fi
done

printf 'All Unit Test lanes reported their required result (mobile mode: %s).\n' "${MOBILE_MODE:-none}"
