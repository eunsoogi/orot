import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { COMPILED_RECORD, REQUESTED_RECORD, SELECTION_JOB } from '../ios-compile-pull-request.mjs';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = yaml.load(readFileSync('.github/workflows/ios-compile.yml', 'utf8'));
const { selection, supersede, device_compile: compile, required } = workflow.jobs;
const stepWith = (job, text) => job.steps.findIndex((step) => JSON.stringify(step).includes(text));

test('pull requests supersede by job and other events keep their workflow group', () => {
  // Only the pull request part of the former expression changed.
  assert.equal(
    workflow.concurrency.group,
    "${{ github.workflow }}-${{ (github.event_name == 'pull_request' && github.run_id) || (github.event_name == 'schedule' && github.run_id) || (github.ref == 'refs/heads/main' && github.sha) || github.ref }}",
  );
  // Outside pull requests every job group holds one run, so nothing there is cancelled by it.
  const owner = '${{ github.event.pull_request.number || github.run_id }}';
  const group = (name) => ({ group: `ios-compile-${name}-${owner}`, 'cancel-in-progress': true });
  assert.deepEqual(selection.concurrency, group('selection'));
  assert.deepEqual(compile.concurrency, group('mac'));
  assert.deepEqual(supersede.concurrency, group('mac'));
  assert.equal(supersede['runs-on'], 'ubuntu-24.04');
  assert.match(supersede.if, /outputs\.compile == 'false' && .*outputs\.supersede == 'true'/);
});

test('the workflow needs no permission beyond reading runs in the selection job', () => {
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(selection.permissions, { contents: 'read', actions: 'read' });
  for (const job of [supersede, compile, required]) assert.equal(job.permissions, undefined);
});

test('the wait result replaces the selection before the inputs are recorded', () => {
  assert.equal(selection.name, SELECTION_JOB);
  const select = stepWith(selection, 'ios-compile-selection.mjs');
  const wait = stepWith(selection, 'ios-compile-pull-request-cli.mjs await');
  const recorded = stepWith(selection, REQUESTED_RECORD);
  assert.ok(select < wait && wait < recorded);
  assert.equal(selection.steps[select]['timeout-minutes'], 5);
  assert.equal(selection.steps[wait].if, "${{ steps.select.outputs.awaited_run != '' }}");
  assert.equal(selection.steps[wait]['continue-on-error'], undefined);
  const chosen = 'steps.takeover.outputs.compile || steps.select.outputs.compile';
  assert.equal(selection.outputs.compile, '${{ ' + chosen + ' }}');
  assert.ok(selection.steps[recorded].if.includes(`(${chosen}) == 'true'`));
});

test('record step names match what later pushes read', () => {
  const number = '${{ github.event.pull_request.number }}';
  const name = (prefix, id) =>
    `${prefix} pr=${number} fingerprint=\${{ steps.${id}.outputs.fingerprint }}`;
  const requested = selection.steps[stepWith(selection, REQUESTED_RECORD)];
  const compiled = stepWith(compile, COMPILED_RECORD);
  assert.equal(requested.name, name(REQUESTED_RECORD, 'select'));
  assert.equal(compile.steps[compiled].name, name(COMPILED_RECORD, 'compiled'));
  // The Mac job records its own checkout, after the compile and only when both values agree.
  assert.ok(stepWith(compile, 'compile-ios-app.sh') < compiled);
  assert.match(
    compile.steps[compiled].if,
    /compiled\.outputs\.fingerprint == needs\.selection\.outputs\.fingerprint/,
  );
  assert.equal(
    compile.steps[stepWith(compile, 'cli.mjs compiled')].if,
    "${{ github.event_name == 'pull_request' }}",
  );
});

test('the required check names the accepted compile and never passes without a result', () => {
  // GitHub's bash stops at a failed [[ ]]; the macOS bash 3.2 does not, so say it explicitly.
  const run = required.steps.at(-1).run.replaceAll(/ \]\]$/gm, ' ]] || exit 1');
  const check = (env) => {
    const result = spawnSync('bash', ['-e', '-c', run], { encoding: 'utf8', env });
    return { passed: result.status === 0, log: result.stdout };
  };
  const reused = {
    SELECTION_RESULT: 'success',
    SELECTION_COMPLETE: 'true',
    COMPILE_SELECTED: 'false',
    COMPILE_RESULT: 'skipped',
    ACCEPTED_COMPILE: 'commit=abc run=500 attempt=1',
  };
  const hit = check(reused);
  assert.equal(hit.passed, true);
  assert.match(hit.log, /accepted_compile=commit=abc run=500 attempt=1/);
  // An older push whose wait was cancelled, a crashed wait, and a compile without a Mac.
  for (const changes of [
    { SELECTION_RESULT: 'cancelled' },
    { SELECTION_RESULT: 'failure' },
    { COMPILE_SELECTED: 'true' },
    { COMPILE_SELECTED: 'true', COMPILE_RESULT: 'cancelled' },
    { COMPILE_SELECTED: 'true', COMPILE_RESULT: 'abandoned' },
    { COMPILE_RESULT: 'failure' },
    { COMPILE_SELECTED: '' },
  ])
    assert.equal(check({ ...reused, ...changes }).passed, false, JSON.stringify(changes));
});
