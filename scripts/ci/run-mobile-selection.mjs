import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listMobileTestFiles } from './mobile-direct-reader-inventory.mjs';
import { createEvidenceReader, PASS_SCHEMA_VERSION } from './mobile-selection-evidence.mjs';
import { decidePlan, predict } from './mobile-selection-decision.mjs';
import {
  findMissedFailures,
  HEALTH_ARTIFACT,
  nextHealthState,
  readMainHistory,
} from './mobile-selection-health.mjs';
import { mobileTestInputs, runtimeIdentity } from './mobile-selection-inputs.mjs';
import {
  countDispositions,
  MOBILE_SHARD_COUNT,
  PLAN_SCHEMA_VERSION,
  reusablePass,
  selectedRunProblems,
} from './mobile-selection-plan.mjs';
import { currentVersions, readQualification } from './mobile-selection-qualification.mjs';
import { mergeAuthoritativeShardResults } from './mobile-shadow-compare.mjs';
import { runGitUnifiedZeroDiff } from './mobile-test-diff-parser.mjs';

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
  writeJson(join(directory, 'plan.json'), {
    schemaVersion: PLAN_SCHEMA_VERSION,
    revision: env.GITHUB_SHA,
    counts,
    ...decided,
  });
  report(env, [
    `Mobile tests: ${decided.mode} (${decided.reason})`,
    `Dispositions: run=${counts.run} reuse=${counts.reuse} skip=${counts.skip}`,
  ]);
  appendFileSync(env.GITHUB_OUTPUT, `mobile_mode=${decided.mode}\n`);
}

function readLanes(directory, file) {
  return readdirSync(directory, { recursive: true })
    .filter((path) => path.endsWith(file))
    .map((path) => readJson(join(directory, path)));
}

function list(_env, [path]) {
  const { mode, tests } = readJson(path);
  if (mode !== 'selected') throw new Error('The plan selects the complete suite');
  const selected = Object.keys(tests).filter((test) => tests[test].action === 'run');
  process.stdout.write(selected.map((test) => `${resolve(ROOT, test)}\n`).join(''));
}

function verify(env, [planPath, lanes]) {
  const results = readLanes(lanes, 'jest-sanitized.json');
  const selected = readJson(planPath);
  const problems = selectedRunProblems({
    plan: selected,
    tests: listMobileTestFiles(ROOT),
    results: results.length === 1 ? results[0] : null,
    revision: env.GITHUB_SHA,
  });
  if (problems.length)
    throw new Error(`Selected mobile tests: ${problems.slice(0, 20).join('; ')}`);
  report(env, [`Every mobile test has a verified disposition: ${JSON.stringify(selected.counts)}`]);
}

/** Record this run's passes, and test reuse against the authoritative results without using it. */
export async function observe(
  env,
  [lanes, passDirectory, comparisonPath],
  { evidence = reader(env), readInputs = mobileTestInputs, diff = runGitUnifiedZeroDiff } = {},
) {
  const { pull_request: pull } = readJson(env.GITHUB_EVENT_PATH);
  const runtimes = [
    ...new Set(readLanes(lanes, 'runtime.json').map((value) => JSON.stringify(value))),
  ];
  const runtime = runtimes.length === 1 ? JSON.parse(runtimes[0]) : null;
  const inputs = readInputs({ root: ROOT, baseSha: pull.base.sha, runtime });
  const shards = readLanes(lanes, 'jest-sanitized.json');
  const results = mergeAuthoritativeShardResults(shards, MOBILE_SHARD_COUNT);
  const identity = {
    runId: Number(env.GITHUB_RUN_ID),
    headSha: pull.head.sha,
    prNumber: pull.number,
  };
  const passed = Object.fromEntries(
    shards
      .flatMap((shard) => (shard.complete ? shard.passedTests : []))
      .filter((test) => inputs.digests[test] && !results.failedTests.includes(test))
      .map((test) => [test, inputs.digests[test]]),
  );
  writeJson(join(passDirectory, 'evidence.json'), {
    schemaVersion: PASS_SCHEMA_VERSION,
    ...identity,
    passed,
  });
  const priorPasses = await evidence.priorPasses({
    prNumber: pull.number,
    branch: pull.head.ref,
    runId: env.GITHUB_RUN_ID,
  });
  const changed = new Set(diff(pull.base.sha, pull.head.sha, ROOT).map((entry) => entry.newPath));
  const proposed = inputs.tests.filter(
    (test) => !changed.has(test) && reusablePass(test, inputs, priorPasses),
  );
  const missed = proposed.filter((test) => results.failedTests.includes(test));
  writeJson(comparisonPath, {
    schemaVersion: 1,
    reuseVersion: currentVersions().reuse,
    ...identity,
    complete: results.complete,
    proposedCount: proposed.length,
    totalTests: inputs.tests.length,
    missed,
  });
  report(env, [
    `Reuse comparison: complete=${results.complete} proposed=${proposed.length}/${inputs.tests.length} missed=${missed.length}`,
    `Recorded passes: ${Object.keys(passed).length}`,
  ]);
}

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
  const inputs = readInputs({ root: ROOT, baseSha: revision, runtime: null });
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
  const state = nextHealthState({
    previous: own ? [own, ...history.states] : history.states,
    unaudited: history.unaudited,
    historyComplete: history.complete || Boolean(own),
    comparison,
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

function runtime(env, [output]) {
  writeJson(output, runtimeIdentity(env));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const commands = { plan, list, verify, observe, audit, runtime };
  const [name, ...args] = process.argv.slice(2);
  try {
    if (!Object.hasOwn(commands, name)) throw new Error(`Use ${Object.keys(commands).join(', ')}`);
    await commands[name](process.env, args);
  } catch (error) {
    process.stderr.write(`Mobile selection failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
