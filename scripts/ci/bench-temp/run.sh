#!/usr/bin/env bash
# Temporary benchmark; removed before review. Usage: run.sh <label> <shard> <workers> <cold|warm>
set -uo pipefail
label="$1" shard="$2" workers="$3" cache="$4"
out="$PWD/artifacts/bench"; mkdir -p "$out"
dir="$RUNNER_TEMP/jest-transform"
rm -rf "$dir" /tmp/jest*; mkdir -p "$dir"
if [[ "$cache" == warm ]]; then cp -a "$RUNNER_TEMP/seed/." "$dir/"; fi
before=$(find "$dir" -type f | wc -l)
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null
raw="$RUNNER_TEMP/raw.json"; rm -f "$raw"
start=$(date +%s.%N)
pnpm --filter @orot/mobile test:unit "--shard=$shard/3" "--maxWorkers=$workers" "--cacheDirectory=$dir" --json "--outputFile=$raw" >"$RUNNER_TEMP/$label.log" 2>&1
status=$?
end=$(date +%s.%N)
tail -8 "$RUNNER_TEMP/$label.log"
node scripts/ci/bench-temp/record.mjs "$raw" "$out/$label.json" "{\"label\":\"$label\",\"shard\":$shard,\"workers\":\"$workers\",\"cache\":\"$cache\",\"status\":$status,\"start\":$start,\"end\":$end,\"filesBefore\":$before,\"filesAfter\":$(find "$dir" -type f | wc -l),\"bytesAfter\":$(du -sb "$dir" | cut -f1)}"
