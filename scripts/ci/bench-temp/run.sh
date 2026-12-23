#!/usr/bin/env bash
# Temporary benchmark; removed before review. Usage: run.sh <label> <shard> <base|cache|full|even>
set -uo pipefail
label="$1" shard="$2" option="$3"
lane="artifacts/lane-$label"; mkdir -p artifacts/bench
rm -rf /tmp/jest* "$RUNNER_TEMP/orot-jest"
unset OROT_JEST_CACHE_DIR OROT_MOBILE_SHARDS
seed=hash
if [[ "$option" == full ]]; then sed -i "s/'75%'/'100%'/" apps/mobile/jest.config.js; fi
if [[ "$option" == even ]]; then
  seed=even
  export OROT_MOBILE_SHARDS=artifacts/shards/shards.json
  sed -i "s|/5\" --json|/5\" \"--testSequencer=\$PWD/scripts/jest/mobile-shard-sequencer.cjs\" --json|" scripts/ci/run-test-suite.sh
  grep -q testSequencer scripts/ci/run-test-suite.sh || exit 9
fi
if [[ "$option" != base ]]; then
  export OROT_JEST_CACHE_DIR="$RUNNER_TEMP/orot-jest"
  mkdir -p "$OROT_JEST_CACHE_DIR"
  [[ -d "$RUNNER_TEMP/seed-$seed" ]] && cp -a "$RUNNER_TEMP/seed-$seed/." "$OROT_JEST_CACHE_DIR/"
fi
grep maxWorkers: apps/mobile/jest.config.js
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null
start=$(date +%s)
scripts/ci/run-test-suite.sh "mobile-$shard" "$lane" >"$RUNNER_TEMP/$label.log" 2>&1
status=$?
end=$(date +%s)
git checkout -q apps/mobile/jest.config.js scripts/ci/run-test-suite.sh
grep -E '^(Tests|Test Suites|Time):|Exceeded timeout|●' "$RUNNER_TEMP/$label.log" | head -40
node -e '
const fs=require("fs"),os=require("os");const [lane,out,meta]=process.argv.slice(1);
const read=(f)=>{try{return JSON.parse(fs.readFileSync(`${lane}/${f}`))}catch{return null}};
const r={...JSON.parse(meta),cpu:os.cpus()[0].model,results:read("jest-sanitized.json")};
fs.writeFileSync(out,JSON.stringify(r));
console.log(r.label,r.cpu,"seconds",r.end-r.start,"suites",r.results?.totalSuites,"failed",JSON.stringify(r.results?.failedTests));
' "$lane" "artifacts/bench/$label.json" "{\"label\":\"$label\",\"shard\":$shard,\"option\":\"$option\",\"status\":$status,\"start\":$start,\"end\":$end}"
