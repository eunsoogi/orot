import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = yaml.load(readFileSync('.github/workflows/ios-compile.yml', 'utf8'));
const { selection, supersede, device_compile: compile, required } = workflow.jobs;

test('the workflow needs no permission beyond reading runs in the selection job', () => {
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(selection.permissions, { contents: 'read', actions: 'read' });
  for (const job of [supersede, compile, required]) assert.equal(job.permissions, undefined);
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
