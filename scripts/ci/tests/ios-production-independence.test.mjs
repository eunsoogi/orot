import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { IOS_TEST_COHORT_NAMES } from '../ios-test-execution-plan.mjs';
import { validateIosTestExecutionResults } from '../ios-test-execution-completeness.mjs';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const read = (path) => yaml.load(readFileSync(path, 'utf8'));
const full = () => read('.github/workflows/e2e-test.yml');

test('selection or production failure, cancellation, skip or a missing result keeps final validation red', () => {
  const { jobs } = full();
  assert.ok(jobs.completeness.needs.includes('production_validation'));
  const success = Object.fromEntries(
    jobs.completeness.needs.map((id) => [id, { result: 'success' }]),
  );
  assert.doesNotThrow(() =>
    validateIosTestExecutionResults(success, IOS_TEST_COHORT_NAMES, true, 'full'),
  );
  for (const job of ['selection', 'production_validation'])
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      const current = structuredClone(success);
      if (result === undefined) delete current[job];
      else current[job].result = result;
      assert.throws(
        () => validateIosTestExecutionResults(current, IOS_TEST_COHORT_NAMES, true, 'full'),
        new RegExp(job + ' expected success'),
      );
    }
});
