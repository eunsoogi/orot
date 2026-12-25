import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectIosCompile } from '../ios-compile-selection.mjs';
import { listMobileTestFiles } from '../mobile-direct-reader-inventory.mjs';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import { selectChecksForEvent } from '../select-changed-paths.mjs';
import { pullRequest } from './mobile-selection-fixtures.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = (name) =>
  yaml.load(readFileSync(join(root, `.github/workflows/${name}.yml`), 'utf8'));
const cli = join(root, 'scripts/ci/run-mobile-selection.mjs');
const SHARDS = Array.from({ length: MOBILE_SHARD_COUNT }, (_, index) => index + 1);
const REVISION = 'c'.repeat(40);

function inDirectory(run) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-selection-cli-'));
  const write = (name, value) => {
    const path = join(directory, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  const command = (args, env = {}) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_SHA: REVISION, ...env },
    });
  try {
    return run({ directory, write, command });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('the planner runs and reports every mobile test while no report qualifies', () => {
  inDirectory(({ directory, write, command }) => {
    const output = join(directory, 'output');
    writeFileSync(output, '');
    const result = command(['plan', directory], {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: write('event.json', pullRequest()),
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_OUTPUT: output,
      OROT_FULL_MOBILE_TESTS: 'true',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), 'mobile_mode=full\n');
    const plan = JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'));
    const tests = listMobileTestFiles(root);
    assert.deepEqual(Object.keys(plan.tests), tests);
    assert.equal(plan.counts.run, tests.length);
    assert.notEqual(command(['list', join(directory, 'plan.json')]).status, 0);
    // Without event details the planner fails, and the required check fails with it.
    assert.notEqual(command(['plan', directory], { GITHUB_OUTPUT: output }).status, 0);
  });
});

test('the selected lane and its gate fail on a missing, failed or partial result', () => {
  const tests = listMobileTestFiles(root);
  const [first] = tests;
  const plan = {
    schemaVersion: 1,
    revision: REVISION,
    mode: 'selected',
    counts: { run: 1 },
    tests: Object.fromEntries(
      tests.map((name) => [
        name,
        name === first
          ? { action: 'run', reason: 'affected' }
          : { action: 'skip', reason: 'not-affected' },
      ]),
    ),
  };
  const verify = (results, overrides = {}) =>
    inDirectory(({ directory, write, command }) => {
      mkdirSync(join(directory, 'lane'));
      if (results) write('lane/jest-sanitized.json', results);
      return command([
        'verify',
        write('plan.json', { ...plan, ...overrides }),
        join(directory, 'lane'),
      ]);
    }).status;
  const passed = { complete: true, passedTests: [first], failedTests: [] };
  assert.equal(verify(passed), 0);
  assert.notEqual(verify(null), 0);
  assert.notEqual(verify({ ...passed, complete: false }), 0);
  assert.notEqual(verify({ ...passed, passedTests: [], failedTests: [first] }), 0);
  assert.notEqual(verify(passed, { revision: 'd'.repeat(40) }), 0);
  inDirectory(({ write, command }) => {
    const listed = command(['list', write('plan.json', plan)]);
    assert.equal(listed.stdout, `${join(root, first)}\n`);
  });
});

test('selection replaces every shard with one job inside the required result', () => {
  const { jobs, on, permissions } = workflow('unit-test');
  assert.deepEqual(permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(on), ['pull_request', 'push', 'workflow_dispatch', 'schedule']);
  assert.equal(
    jobs.mobile_shard_1.with.mobile_plan,
    "${{ needs.selection.outputs.mobile_mode == 'selected' && needs.selection.outputs.mobile_plan || '' }}",
  );
  assert.doesNotMatch(jobs.mobile_shard_1.if, /mobile_mode/);
  // Anything other than an explicit selected mode keeps the complete partition.
  const shards = Object.keys(jobs).filter((id) => id.startsWith('mobile_shard_'));
  assert.deepEqual(
    shards,
    SHARDS.map((id) => `mobile_shard_${id}`),
  );
  for (const id of SHARDS) assert.equal(jobs[`mobile_shard_${id}`].with.lane, `mobile-${id}`);
  for (const id of shards.slice(1))
    assert.match(jobs[id].if, /&& needs\.selection\.outputs\.mobile_mode != 'selected' \}\}$/);
  assert.equal(jobs.unit_tests.name, 'Unit and component tests');
  assert.equal(jobs.unit_tests.if, '${{ always() }}');
  const verify = jobs.unit_tests.steps.at(-1);
  assert.match(verify.run, /run-mobile-selection\.mjs verify /);
  assert.equal(verify['continue-on-error'], undefined);
  const plan = jobs.selection.steps.find((step) => step.id === 'mobile');
  assert.equal(plan['continue-on-error'], undefined);
  assert.equal(plan.env.OROT_FULL_MOBILE_TESTS, '${{ vars.OROT_FULL_MOBILE_TESTS }}');
});

test('daily and release validation run the complete suite and a real compile', () => {
  for (const name of ['unit-test', 'ios-compile'])
    assert.deepEqual(workflow(name).on.schedule, [{ cron: '0 17 * * *' }]);
  for (const event of ['schedule', 'workflow_dispatch']) {
    assert.equal(selectChecksForEvent(event, {}).unit_tests, true);
    assert.equal(selectIosCompile(event, {}).compile, true);
  }
  const { jobs } = workflow('release');
  assert.deepEqual(jobs.publish.needs, ['verify', 'host_regressions', 'unit_suite', 'ios_compile']);
  assert.deepEqual(jobs.unit_suite.strategy.matrix.lane, [
    ...SHARDS.map((id) => `mobile-${id}`),
    'packages',
  ]);
  // No plan reaches the release lanes, so nothing there can be selected or reused.
  assert.deepEqual(jobs.unit_suite.with, { lane: '${{ matrix.lane }}' });
  assert.equal(jobs.ios_compile.uses, './.github/workflows/ios-compile.yml');
  assert.ok('workflow_call' in workflow('ios-compile').on);
  for (const id of ['unit_suite', 'ios_compile']) {
    assert.equal(jobs[id].needs, 'verify');
    assert.equal(jobs[id].if, undefined);
    assert.equal(jobs[id]['continue-on-error'], undefined);
  }
});

test('every consumer of shard results waits for and counts all shards', () => {
  const { jobs } = workflow('unit-test');
  const shards = SHARDS.map((id) => `mobile_shard_${id}`);
  assert.deepEqual(jobs.unit_tests.needs, ['selection', ...shards, 'unit_packages']);
  const gate = jobs.unit_tests.steps.find((step) => step.run?.includes('require-unit-lanes.sh'));
  for (const id of shards) assert.equal(gate.env[id.toUpperCase()], `\${{ needs.${id}.result }}`);
  assert.deepEqual(jobs.mobile_shadow_pilot.needs, ['selection', ...shards]);
  assert.equal(
    jobs.mobile_shadow_pilot.with.shards_succeeded,
    `\${{ ${shards.map((id) => `needs.${id}.result == 'success'`).join(' && ')} }}`,
  );
  // The comparison command has an older default, so a missing count would accept a partial run.
  const compare = workflow('mobile-shadow-pilot').jobs.pilot.steps.find((step) =>
    step.run?.includes('run-mobile-shadow-pilot.mjs compare'),
  );
  assert.match(compare.run, new RegExp(`--expected-shards ${MOBILE_SHARD_COUNT} `));
  const suite = readFileSync(join(root, 'scripts/ci/run-test-suite.sh'), 'utf8');
  assert.ok(suite.includes(`mobile-[1-${MOBILE_SHARD_COUNT}])`));
  assert.ok(suite.includes(`"--shard=\${lane#mobile-}/${MOBILE_SHARD_COUNT}"`));
});

test('pull requests never save a map, and only main publishes the missed-failure record', () => {
  const { steps } = workflow('mobile-shadow-pilot').jobs.pilot;
  for (const step of steps.filter(({ uses }) => /^actions\/cache(?:\/save)?@/.test(uses ?? '')))
    assert.match(step.if, /github\.ref == 'refs\/heads\/main'/);
  const record = steps.find((step) => step.with?.name === 'ci-mobile-selection-health');
  assert.equal(record.if, "${{ github.event_name != 'pull_request' }}");
  assert.equal(record.with['if-no-files-found'], 'error');
  // The reuse comparison must not change or stop the selection comparison.
  const reuse = steps.findIndex((step) => step.run?.includes(' observe '));
  const pilot = steps.findIndex((step) =>
    step.run?.includes('run-mobile-shadow-pilot.mjs compare'),
  );
  assert.ok(pilot >= 0 && reuse > pilot);
  assert.equal(steps[reuse]['continue-on-error'], true);
});
