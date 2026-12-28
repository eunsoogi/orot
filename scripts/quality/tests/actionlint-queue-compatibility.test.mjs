import assert from 'node:assert/strict';
import test from 'node:test';
import { actionlintInvocationArgs } from '../lint.mjs';

test('all workflows remain actionlint-checked while only listed files use a compatibility diagnostic', () => {
  const paths = [
    '.github/workflows/ci.yml',
    '.github/workflows/e2e-test.yml',
    '.github/workflows/ios-focused.yml',
  ];
  const invocations = actionlintInvocationArgs(paths);

  assert.deepEqual(invocations, [
    ['.github/workflows/ci.yml'],
    [
      '-ignore',
      'unexpected key "queue" for "concurrency" section',
      '.github/workflows/e2e-test.yml',
    ],
    [
      '-ignore',
      'unexpected key "background" for step to execute action',
      '.github/workflows/ios-focused.yml',
    ],
  ]);
  const checkedPaths = invocations.flatMap((args) =>
    args.filter((arg) => arg.startsWith('.github/workflows/')),
  );
  assert.deepEqual(checkedPaths.sort(), paths.sort());
});
