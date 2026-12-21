#!/usr/bin/env bash
set -uo pipefail

if [[ $# -ne 2 ]]; then
  printf 'Usage: %s <unit|packages|mobile-1|mobile-2|mobile-3> <artifact-directory>\n' "$0" >&2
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
  mobile-[1-3])
    is_mobile_shard=true
    raw_jest_json="$artifact_dir/jest-raw.json"
    command=(pnpm --filter @orot/mobile test:unit "--shard=${lane#mobile-}/3" --json "--outputFile=$PWD/$raw_jest_json")
    expected_runs=1
    ;;
  *)
    printf 'Unknown unit lane: %s\n' "$lane" >&2
    exit 2
    ;;
esac

log_path="$artifact_dir/unit-test.log"
if [[ "$is_mobile_shard" == true && "${OROT_MOBILE_TEST_MAP_COLLECT:-0}" == "1" ]]; then
  export OROT_MOBILE_TEST_MAP_DIR="$PWD/$artifact_dir/test-map"
fi

scripts/ci/run-command.sh unit "$log_path" -- "${command[@]}"
command_status=$?

if [[ "$is_mobile_shard" == true ]]; then
  # Sanitize Jest JSON immediately and delete the raw file so no sensitive test output is uploaded.
  node scripts/ci/run-mobile-shadow-pilot.mjs sanitize "$raw_jest_json" "$artifact_dir/jest-sanitized.json" || true
  rm -f "$raw_jest_json"
  rm -rf "$artifact_dir/test-map/linemaps"
fi

node scripts/ci/require-jest-summary.mjs "$log_path" unit "$expected_runs"
summary_status=$?
if [[ "$command_status" -ne 0 ]]; then exit "$command_status"; fi
exit "$summary_status"
