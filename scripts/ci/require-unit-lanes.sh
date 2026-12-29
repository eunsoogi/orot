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

# An active selected lane must pass, while explicitly empty lanes must be skipped.
if [[ "$expected" == success && "${MOBILE_MODE:-}" != full && "${MOBILE_MODE:-}" != selected ]]; then
  printf 'Mobile test mode must be full or selected.\n' >&2
  exit 1
fi

# Validate the planner's explicit active-lane roster. Unknown or repeated names fail closed.
active_lanes=()
if [[ "$expected" == success && "${MOBILE_MODE:-}" == selected ]]; then
  read -r -a active_lanes <<<"${MOBILE_LANES:-}"
  if [[ "${#active_lanes[@]}" -eq 0 ]]; then
    printf 'No selected mobile lane was planned.\n' >&2
    exit 1
  fi
  seen=' '
  for lane in "${active_lanes[@]}"; do
    if [[ "$lane" != mobile-[1-5] || "$seen" == *" $lane "* ]]; then
      printf 'Invalid selected mobile lane: %s.\n' "$lane" >&2
      exit 1
    fi
    seen+="$lane "
  done
fi
for lane in MOBILE_SHARD_{1..5} UNIT_PACKAGES; do
  required="$expected"
  if [[ "$expected" == success && "${MOBILE_MODE:-}" == selected && "$lane" == MOBILE_SHARD_* ]]; then
    [[ "$seen" == *" mobile-${lane#MOBILE_SHARD_} "* ]] || required=skipped
  fi
  if [[ "${!lane:-}" != "$required" ]]; then
    printf 'Unit test lane %s did not report the required %s result.\n' "$lane" "$required" >&2
    exit 1
  fi
done

printf 'All Unit Test lanes reported their required result (mobile mode: %s).\n' "${MOBILE_MODE:-none}"
