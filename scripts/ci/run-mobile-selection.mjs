import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listMobileTestFiles } from './mobile-direct-reader-inventory.mjs';
import { createEvidenceReader } from './mobile-selection-evidence.mjs';
import { decidePlan, predict } from './mobile-selection-decision.mjs';
import {
  findMissedFailures,
  HEALTH_ARTIFACT,
  nextHealthState,
  readMainHistory,
  readPrComparisonHistory,
} from './mobile-selection-health.mjs';
import { mobileTestInputs } from './mobile-selection-inputs.mjs';
import {
  countDispositions,
  MOBILE_SHARD_COUNT,
  PLAN_SCHEMA_VERSION,
} from './mobile-selection-plan.mjs';
import {
  createSelectedDispatch,
  MOBILE_LANES,
  requirePlannedShards,
} from './mobile-selected-dispatch.mjs';
import { createSelectedCommands, identityFor } from './mobile-selected-commands.mjs';
import { readQualification } from './mobile-selection-qualification.mjs';
import { mergeAuthoritativeShardResults } from './mobile-shadow-compare.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
}

function report(env, lines) {
  process.stdout.write(`${lines.join('\n')}\n`);
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.map((line) => `- ${line}`).join('\n')}\n`);
}

const reader = (env) =>
  createEvidenceReader({ repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN });

async function plan(env, [directory]) {
  const payload = readJson(env.GITHUB_EVENT_PATH);
  const decided = await decidePlan({
    env,
    payload,
    tests: listMobileTestFiles(ROOT),
    qualification: readQualification(ROOT),
    evidence: () => reader(env),
  });
  const counts = countDispositions(decided);
  const record = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    revision: env.GITHUB_SHA,
    shardCount: MOBILE_SHARD_COUNT,
    counts,
    ...decided,
  };
  if (record.mode === 'selected')
    record.dispatch = createSelectedDispatch(record, identityFor(env));
  writeJson(join(directory, 'plan.json'), record);
  report(env, [
    `Mobile tests: ${decided.mode} (${decided.reason})`,
    `Dispositions: run=${counts.run} skip=${counts.skip}`,
  ]);
  appendFileSync(env.GITHUB_OUTPUT, `mobile_mode=${decided.mode}\n`);
  const shards = MOBILE_LANES.flatMap((lane, i) =>
    record.mode === 'full' || record.dispatch.lanes[lane].length > 0 ? [i + 1] : [],
  );
  appendFileSync(env.GITHUB_OUTPUT, `mobile_shards=${JSON.stringify(shards)}\n`);
}

/** Print Jest's --shard value of a lane, so that the number of shards is written in one place. */
function shard(env, [lane]) {
  const index = MOBILE_LANES.indexOf(lane);
  if (index < 0) throw new Error(`unknown mobile lane ${lane}`);
  process.stdout.write(`${index + 1}/${MOBILE_SHARD_COUNT}\n`);
}

/** Print every shard number as JSON for a run that never selects. */
function shards() {
  process.stdout.write(`${JSON.stringify(MOBILE_LANES.map((_, i) => i + 1))}\n`);
}

function requireShards(env, [mode, json]) {
  requirePlannedShards(mode, json);
}

function readLanes(directory, file) {
  return readdirSync(directory, { recursive: true })
    .filter((path) => path.endsWith(file))
    .map((path) => readJson(join(directory, path)));
}

const selectedCommands = createSelectedCommands({ ROOT, readJson, writeJson, report, readLanes });

/** Compare a complete main run with its predicted tests and carry missed failures forward. */
export async function audit(
  env,
  [lanes, output],
  {
    evidence = reader(env),
    readInputs = mobileTestInputs,
    predictTests = predict,
    qualification = readQualification(ROOT),
  } = {},
) {
  const revision = env.GITHUB_SHA;
  const runId = Number(env.GITHUB_RUN_ID);
  const results = mergeAuthoritativeShardResults(
    readLanes(lanes, 'jest-sanitized.json'),
    MOBILE_SHARD_COUNT,
  );
  const inputs = readInputs({ root: ROOT });
  const map = await evidence.mainMap(revision, { strict: true });
  const prediction = map
    ? predictTests(map, revision, inputs)
    : { complete: false, reason: 'map-unavailable' };
  const active = qualification.selection ? qualification : null;
  const pullRequestPlan =
    active && results.failedTests.length ? await evidence.mergedPlan(revision) : null;
  const comparison = findMissedFailures({ prediction, results, revision, runId, pullRequestPlan });
  // An earlier attempt of this run may already hold a miss that this attempt cannot see.
  const own = await evidence.artifact({ id: runId }, HEALTH_ARTIFACT, 'health.json');
  const history = await readMainHistory(evidence, { excludedRunId: runId, auditing: true });
  const previous = own ? [own, ...history.states] : history.states;
  // A forced full run and a changed selector still carry every observed PR miss forward.
  const prEvidence = await readPrComparisonHistory(evidence, previous, qualification, {
    excludedRunId: runId,
  });
  const state = nextHealthState({
    previous,
    unaudited: history.unaudited,
    historyComplete: history.complete || Boolean(own),
    comparison,
    prEvidence,
    qualification: active,
    revision,
    runId,
  });
  writeJson(output, state);
  for (const miss of state.misses)
    process.stdout.write(`::error title=Missed mobile failure::${miss.sha} ${miss.test}\n`);
  report(env, [
    `Predicted tests: ${prediction.complete ? prediction.affected.size : inputs.tests.length}/${inputs.tests.length} (${prediction.reason})`,
    `Complete run: complete=${comparison.complete} failed=${comparison.failed.length} missed=${comparison.misses.length}`,
    `Open missed failures: ${state.misses.map((miss) => `${miss.sha} ${miss.test}`).join(', ') || 'none'}`,
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const commands = {
    plan,
    ...selectedCommands,
    shard,
    shards,
    'require-shards': requireShards,
    audit,
  };
  const [name, ...args] = process.argv.slice(2);
  try {
    if (!Object.hasOwn(commands, name)) throw new Error(`Use ${Object.keys(commands).join(', ')}`);
    await commands[name](process.env, args);
  } catch (error) {
    process.stderr.write(`Mobile selection failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
