import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import { FULL_SWEEP_PATHS, selectDeletionSweep } from '../select-deletion-sweep.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = (name) =>
  yaml.load(readFileSync(join(root, `.github/workflows/${name}.yml`), 'utf8'));

const pull = {
  action: 'synchronize',
  pull_request: { base: { sha: 'a'.repeat(40) }, head: { sha: 'b'.repeat(40) } },
};
const changing = (paths, options = {}) =>
  selectDeletionSweep('pull_request', pull, {
    runDiff: () => paths.map((path) => `M\0${path}\0`).join(''),
    ...options,
  });

test('a pull request that changes related code runs every database call', () => {
  for (const path of [
    'apps/mobile/src/storage/agentMemoryExactDeletion.ts',
    'apps/mobile/src/storage/testSupport/deletionPositions.ts',
    'apps/mobile/src/storage/__tests__/deletionDuringAnswer.sqlite.test.ts',
    'apps/mobile/src/aiFeatures/integration/memoryEvidence.ts',
    'apps/mobile/src/aiFeatures/integration/testSupport/coldRagFactoryFixture.ts',
    'apps/mobile/src/ragConversation/conversationWorkflowContinuation.ts',
    'apps/mobile/src/memory/savedAgentMemoryDeletion.ts',
    'packages/storage/__tests__/sqliteTestDatabase.ts',
    'packages/agent-runtime/src/index.ts',
    '.github/workflows/unit-test-lane.yml',
    'scripts/ci/select-deletion-sweep.mjs',
    'pnpm-lock.yaml',
  ])
    assert.deepEqual(changing(['docs/a.md', path]), { full: true, reason: path }, path);
});

test('another pull request skips the calls that are shown to be equal', () => {
  const other = { full: false, reason: 'no-related-path' };
  assert.deepEqual(
    changing([
      'docs/development.md',
      'apps/mobile/src/diet/DietPanel.tsx',
      'apps/mobile/ios/OrotMobile/AppDelegate.swift',
      // A test outside the storage code is no input of these tests.
      'apps/mobile/src/memory/__tests__/AuthoredMemoryDelete.sqlite.test.ts',
      'apps/mobile/src/ragConversation/title.test.ts',
    ]),
    other,
  );
  assert.deepEqual(changing([]), other);
});

test('a moved file counts at both of its places', () => {
  const runDiff = () => 'R100\0apps/mobile/src/storage/a.ts\0apps/mobile/src/diet/a.ts\0';
  assert.equal(changing([], { runDiff }).full, true);
});

test('the daily and manual runs and every doubt run all calls', () => {
  for (const event of ['schedule', 'workflow_dispatch', 'merge_group', ''])
    assert.equal(selectDeletionSweep(event, null).full, true, event);
  assert.equal(selectDeletionSweep('pull_request', null).full, true);
  const runDiff = () => {
    throw new Error('no diff');
  };
  assert.equal(changing([], { runDiff }).full, true);
  for (const force of ['true', '1', 'yes']) assert.equal(changing([], { force }).full, true);
  for (const force of ['', 'false', undefined]) assert.equal(changing([], { force }).full, false);
  assert.equal(selectDeletionSweep('push', null).full, false);
  assert.equal(selectDeletionSweep('push', null, { force: 'true' }).full, true);
});

test('every listed path exists', () => {
  const workflows = readdirSync(join(root, '.github/workflows'));
  for (const path of FULL_SWEEP_PATHS)
    assert.ok(
      existsSync(join(root, path)) ||
        workflows.some((name) => `.github/workflows/${name}`.startsWith(path)),
      path,
    );
});

test('the command writes the choice, also without event details', () => {
  const directory = mkdtempSync(join(tmpdir(), 'deletion-sweep-'));
  const output = join(directory, 'output');
  writeFileSync(output, '');
  try {
    const result = spawnSync(process.execPath, ['scripts/ci/select-deletion-sweep.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'pull_request', GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8'), 'deletion_sweep=full\n');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('every shard gets the choice, and only an explicit choice shortens the sweeps', () => {
  const { jobs, on } = workflow('unit-test');
  const step = jobs.selection.steps.find(({ id }) => id === 'sweep');
  assert.match(step.run, /select-deletion-sweep\.mjs$/);
  assert.equal(step['continue-on-error'], undefined);
  assert.equal(step.env.OROT_FULL_DELETION_SWEEP, '${{ vars.OROT_FULL_DELETION_SWEEP }}');
  assert.equal(jobs.selection.outputs.deletion_sweep, '${{ steps.sweep.outputs.deletion_sweep }}');
  for (let id = 1; id <= MOBILE_SHARD_COUNT; id += 1)
    assert.equal(
      jobs[`mobile_shard_${id}`].with.deletion_sweep,
      '${{ needs.selection.outputs.deletion_sweep }}',
    );
  assert.equal(on.schedule.length, 1);
  const lane = workflow('unit-test-lane');
  // The release does not pass the input, so it runs every call.
  assert.equal(lane.on.workflow_call.inputs.deletion_sweep.default, 'full');
  const { env } = lane.jobs.test.steps.find(({ run }) => run?.includes('run-test-suite.sh'));
  assert.equal(
    env.OROT_FULL_DELETION_SWEEP,
    "${{ inputs.deletion_sweep == 'short' && '0' || '1' }}",
  );
  // The checks of equal files are left to the daily, manual and release runs.
  assert.equal(
    env.OROT_CHECK_EQUAL_FILES,
    "${{ (inputs.deletion_sweep == 'short' || github.event_name == 'pull_request') && '0' || '1' }}",
  );
});
