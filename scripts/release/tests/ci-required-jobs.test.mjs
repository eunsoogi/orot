import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUIRED_CI_JOBS,
  REQUIRED_CI_JOBS_BY_WORKFLOW,
  TRUSTED_CI_WORKFLOW_PATHS,
} from '../ci-required-jobs.mjs';

test('release gate separates 18 protected checks from the trusted nightly E2E run', () => {
  const expected = {
    '.github/workflows/code-quality.yml': [
      'Maintained file inventory',
      'Lint / JavaScript',
      'Lint / TypeScript',
      'Lint / Swift',
      'Lint / Objective-C',
      'Lint / Shell',
      'Lint / Ruby',
      'Lint / YAML',
      'Lint / JSON',
      'Lint / XML',
      'Lint / Properties',
      'Source LOC policy',
      'Format check',
      'duplication / Duplication report',
    ],
    '.github/workflows/unit-test.yml': ['TypeScript typecheck', 'Unit and component tests'],
    '.github/workflows/policy-check.yml': ['CI, release, and quality gate tests'],
    '.github/workflows/ios-compile.yml': ['iOS app compile'],
  };

  assert.deepEqual(REQUIRED_CI_JOBS_BY_WORKFLOW, expected);
  assert.deepEqual(TRUSTED_CI_WORKFLOW_PATHS, [
    ...Object.keys(expected),
    '.github/workflows/e2e-test.yml',
  ]);
  assert.deepEqual(REQUIRED_CI_JOBS, Object.values(expected).flat());
  assert.equal(REQUIRED_CI_JOBS.length, 18);
  assert.equal(REQUIRED_CI_JOBS_BY_WORKFLOW['.github/workflows/e2e-test.yml'], undefined);
  assert.equal(new Set(REQUIRED_CI_JOBS).size, REQUIRED_CI_JOBS.length);
});
