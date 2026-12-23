#!/usr/bin/env bash
# Temporary benchmark; removed before review. Usage: run.sh <label> <shard> <before|after>
set -uo pipefail
label="$1" shard="$2" option="$3"
lane="artifacts/lane-$label"; mkdir -p artifacts/bench
rm -rf /tmp/jest* "$RUNNER_TEMP/orot-jest"
unset OROT_JEST_CACHE_DIR OROT_MOBILE_SHARDS
if [[ "$option" == before ]]; then
  sed -i "s/'100%'/'75%'/" apps/mobile/jest.config.js
else
  export OROT_MOBILE_SHARDS=artifacts/shards/shards.json OROT_JEST_CACHE_DIR="$RUNNER_TEMP/orot-jest"
  mkdir -p "$RUNNER_TEMP/orot-jest"
  [[ -d "$RUNNER_TEMP/seed/orot-jest" ]] && cp -a "$RUNNER_TEMP/seed/orot-jest/." "$RUNNER_TEMP/orot-jest/"
fi
grep maxWorkers: apps/mobile/jest.config.js
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null
start=$(date +%s)
scripts/ci/run-test-suite.sh "mobile-$shard" "$lane" >"$RUNNER_TEMP/$label.log" 2>&1
status=$?
end=$(date +%s)
git checkout -q apps/mobile/jest.config.js
grep -E '^(Tests|Test Suites|Time):|Exceeded timeout|●' "$RUNNER_TEMP/$label.log" | head -40
node -e '
const fs=require("fs"),os=require("os");const [lane,out,meta]=process.argv.slice(1);
const read=(f)=>{try{return JSON.parse(fs.readFileSync(`${lane}/${f}`))}catch{return null}};
const r={...JSON.parse(meta),cpu:os.cpus()[0].model,results:read("jest-sanitized.json"),durations:read("durations.json")?.durations};
fs.writeFileSync(out,JSON.stringify(r));
console.log(r.label,r.cpu,"seconds",r.end-r.start,"suites",r.results?.totalSuites,"failed",JSON.stringify(r.results?.failedTests));
' "$lane" "artifacts/bench/$label.json" "{\"label\":\"$label\",\"shard\":$shard,\"option\":\"$option\",\"collect\":\"${OROT_MOBILE_TEST_MAP_COLLECT:-0}\",\"status\":$status,\"start\":$start,\"end\":$end}"
