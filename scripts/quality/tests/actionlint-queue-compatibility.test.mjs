import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { actionlintInvocationArgs } from '../lint.mjs';

test('all workflows remain actionlint-checked while only queued E2E files use the compatibility diagnostic', () => {
  const paths = ['.github/workflows/ci.yml', '.github/workflows/e2e-test.yml'];
  const invocations = actionlintInvocationArgs(paths);

  assert.deepEqual(invocations, [
    ['.github/workflows/ci.yml'],
    [
      '-ignore',
      'unexpected key "queue" for "concurrency" section',
      '.github/workflows/e2e-test.yml',
    ],
  ]);
  const checkedPaths = invocations.flatMap((args) =>
    args.filter((arg) => arg.startsWith('.github/workflows/')),
  );
  assert.deepEqual(checkedPaths.sort(), paths.sort());
});

test('background step diagnostics are ignored for the focused workflow only', () => {
  const focused = '.github/workflows/ios-focused.yml';
  const workflows = readdirSync('.github/workflows')
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => `.github/workflows/${name}`);
  const invocations = actionlintInvocationArgs(workflows);
  const diagnostics = [
    'unexpected key "background" for step to execute action',
    'step must run script with "run" section or run action with "uses" section',
  ];

  assert.deepEqual(
    invocations.filter((args) => args.some((arg) => diagnostics.includes(arg))),
    [['-ignore', diagnostics[0], '-ignore', diagnostics[1], focused]],
  );
  // Every workflow is still checked exactly once, and all but the two named files without any exception.
  assert.deepEqual(
    invocations.flatMap((args) => args.filter((arg) => workflows.includes(arg))).sort(),
    workflows.toSorted(),
  );
  assert.equal(invocations[0].length, workflows.length - 2);
  assert.ok(!invocations[0].includes('-ignore'));
});
