#!/usr/bin/env bash
set -uo pipefail

if [[ $# -ne 2 ]]; then
  printf 'Usage: %s <unit|packages|mobile-1..mobile-5|mobile-selected> <artifact-directory>\n' "$0" >&2
  exit 2
fi

lane="$1"
artifact_dir="$2"
mkdir -p "$artifact_dir"

is_mobile_shard=false
case "$lane" in
  unit)
    command=(pnpm test:unit)
    expected_runs=10
    ;;
  packages)
    command=(pnpm test:unit:packages)
    expected_runs=9
    ;;
  mobile-[1-5])
    is_mobile_shard=true
    raw_jest_json="$artifact_dir/jest-raw.json"
    command=(pnpm --filter @orot/mobile test:unit "--shard=${lane#mobile-}/5" "--testSequencer=$PWD/scripts/jest/shard-sequencer.cjs" --json "--outputFile=$PWD/$raw_jest_json")
    expected_runs=1
    ;;
  mobile-selected)
    is_mobile_shard=true
    raw_jest_json="$artifact_dir/jest-raw.json"
    # Fail before Jest starts when the plan is missing; an empty list would run nothing.
    planned="$(node scripts/ci/run-mobile-selection.mjs list artifacts/mobile-plan/plan.json)" || exit 1
    [[ -n "$planned" ]] || exit 1
    selected=()
    while IFS= read -r test_path; do selected+=("$test_path"); done <<<"$planned"
    command=(pnpm --filter @orot/mobile test:unit --json "--outputFile=$PWD/$raw_jest_json" --runTestsByPath "${selected[@]}")
    expected_runs=1
    ;;
  *)
    printf 'Unknown unit lane: %s\n' "$lane" >&2
    exit 2
    ;;
esac

if [[ "$is_mobile_shard" == true && -n "${OROT_JEST_CACHE_DIR:-}" ]]; then
  command+=("--cacheDirectory=$OROT_JEST_CACHE_DIR")
fi

log_path="$artifact_dir/unit-test.log"
if [[ "${OROT_MOBILE_TEST_MAP_COLLECT:-0}" == "1" ]]; then
  export OROT_MOBILE_TEST_MAP_DIR="$PWD/$artifact_dir/test-map"
fi
# Every mobile run records what its tests show; docs/user-features.md is checked against it.
if [[ "$is_mobile_shard" == true ]]; then
  export OROT_USER_FEATURE_DIR="$PWD/$artifact_dir/user-features"
fi

scripts/ci/run-command.sh unit "$log_path" -- "${command[@]}"
command_status=$?

if [[ "$is_mobile_shard" == true ]]; then
  # Needs the times of the files, which the sanitized result leaves out.
  node scripts/ci/warn-long-mobile-tests.mjs "$raw_jest_json" || true
  # Sanitize Jest JSON immediately and delete the raw file so no sensitive test output is uploaded.
  node scripts/ci/run-mobile-shadow-pilot.mjs sanitize "$raw_jest_json" "$artifact_dir/jest-sanitized.json" || true
  # Earlier passes are comparable only on the same Node.js and runner image.
  node scripts/ci/run-mobile-selection.mjs runtime "$artifact_dir/runtime.json" || true
  rm -f "$raw_jest_json"
fi
rm -rf "$artifact_dir/test-map/linemaps"

node scripts/ci/require-jest-summary.mjs "$log_path" unit "$expected_runs"
summary_status=$?
if [[ "$command_status" -ne 0 ]]; then exit "$command_status"; fi
exit "$summary_status"
