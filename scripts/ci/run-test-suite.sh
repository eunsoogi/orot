#!/usr/bin/env bash
set -uo pipefail

if [[ $# -ne 2 ]]; then
  printf 'Usage: %s <unit|packages|mobile-1..mobile-5> <artifact-directory>\n' "$0" >&2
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
    if [[ -n "${OROT_MOBILE_PLAN:-}" ]]; then
      # Only the exact assigned paths run in a selected lane. Missing or empty is an error.
      planned="$(node scripts/ci/run-mobile-selection.mjs list "$OROT_MOBILE_PLAN" "$lane")" || exit 1
      [[ -n "$planned" ]] || exit 1
      selected=()
      while IFS= read -r test_path; do selected+=("$test_path"); done <<<"$planned"
      command=(pnpm --filter @orot/mobile test:unit "--testSequencer=$PWD/scripts/jest/shard-sequencer.cjs" --json "--outputFile=$PWD/$raw_jest_json" --runTestsByPath "${selected[@]}")
    else
      command=(pnpm --filter @orot/mobile test:unit "--shard=${lane#mobile-}/5" "--testSequencer=$PWD/scripts/jest/shard-sequencer.cjs" --json "--outputFile=$PWD/$raw_jest_json")
    fi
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

if [[ "$is_mobile_shard" == true ]]; then
  # Three workers share 16 GB. Without a limit, Node lets each one grow to about 4 GB before it collects (#5096).
  # The daily, manual and release runs need more than 1536 MB: docs/ci-performance.md has the values.
  heap_limit=--max-old-space-size=3072
  command=(env "NODE_OPTIONS=${NODE_OPTIONS:+$NODE_OPTIONS }$heap_limit" scripts/ci/with-memory-watch.sh "${command[@]}")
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
receipt_status=0
feature_status=0

if [[ "$is_mobile_shard" == true ]]; then
  # Needs the times of the files, which the sanitized result leaves out.
  node scripts/ci/warn-long-mobile-tests.mjs "$raw_jest_json" || true
  # Sanitize Jest JSON immediately and delete the raw file so no sensitive test output is uploaded.
  node scripts/ci/run-mobile-shadow-pilot.mjs sanitize "$raw_jest_json" "$artifact_dir/jest-sanitized.json" || true
  if [[ -n "${OROT_MOBILE_PLAN:-}" ]]; then
    node scripts/ci/run-mobile-selection.mjs receipt "$OROT_MOBILE_PLAN" "$lane" "$raw_jest_json" "$artifact_dir/jest-sanitized.json" "$artifact_dir/selected-lane.json" || receipt_status=$?
  fi
  rm -f "$raw_jest_json"
  # Resolve source names before uploading. The aggregate job has no installed dependencies.
  if [[ -d "$OROT_USER_FEATURE_DIR" ]]; then
    node scripts/ci/user-features.mjs name "$OROT_USER_FEATURE_DIR" || feature_status=$?
  elif [[ "$command_status" -eq 0 ]]; then
    printf 'Mobile lane %s did not record user feature evidence.\n' "$lane" >&2
    feature_status=1
  fi
fi
rm -rf "$artifact_dir/test-map/linemaps"

node scripts/ci/require-jest-summary.mjs "$log_path" unit "$expected_runs"
summary_status=$?
if [[ "$command_status" -ne 0 ]]; then exit "$command_status"; fi
if [[ "$receipt_status" -ne 0 ]]; then exit "$receipt_status"; fi
if [[ "$feature_status" -ne 0 ]]; then exit "$feature_status"; fi
exit "$summary_status"
