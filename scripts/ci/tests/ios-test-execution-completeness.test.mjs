import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IOS_INTEGRATION_COHORT_NAMES,
  IOS_TEST_COHORT_NAMES,
  iosTestExecutionPlan,
} from '../ios-test-execution-plan.mjs';
import { validateIosTestExecutionResults } from '../ios-test-execution-completeness.mjs';

function resultsFor(selectedCohorts, oauthRequired, validationTier = 'pr') {
  const plan = iosTestExecutionPlan(selectedCohorts);
  const debug = plan.some((entry) => entry.configuration === 'Debug');
  const release = plan.some((entry) => entry.configuration === 'Release');
  return {
    selection: { result: 'success' },
    plan: { result: 'success' },
    production_validation: { result: 'success' },
    oauth_products: { result: oauthRequired ? 'success' : 'skipped' },
    oauth_execution: { result: oauthRequired ? 'success' : 'skipped' },
    debug_products: { result: debug ? 'success' : 'skipped' },
    release_products: { result: release ? 'success' : 'skipped' },
    debug_execution: { result: debug ? 'success' : 'skipped' },
    release_execution: { result: release ? 'success' : 'skipped' },
    authentication: {
      result: ['full', 'candidate'].includes(validationTier) ? 'success' : 'skipped',
    },
  };
}

test('full release dispatch requires every producer and executor, including separate OAuth', () => {
  const results = resultsFor(IOS_TEST_COHORT_NAMES, true, 'full');

  const complete = validateIosTestExecutionResults(results, IOS_TEST_COHORT_NAMES, true, 'full');
  assert.deepEqual(complete.selectedCohorts, IOS_TEST_COHORT_NAMES);
  assert.equal(complete.validationTier, 'full');
});

test('candidate validation also requires every cohort, OAuth, and producer result', () => {
  const results = resultsFor(IOS_TEST_COHORT_NAMES, true, 'candidate');
  const complete = validateIosTestExecutionResults(
    results,
    IOS_TEST_COHORT_NAMES,
    true,
    'candidate',
  );

  assert.equal(complete.validationTier, 'candidate');
  assert.throws(
    () => validateIosTestExecutionResults(results, ['core-ui'], true, 'candidate'),
    /Full validation requires the canonical complete cohort inventory/,
  );
  assert.throws(
    () =>
      validateIosTestExecutionResults(
        resultsFor(IOS_TEST_COHORT_NAMES, false, 'candidate'),
        IOS_TEST_COHORT_NAMES,
        false,
        'candidate',
      ),
    /Full validation requires OAuth/,
  );
});

test('the daily integration run requires every one of its jobs', () => {
  const names = IOS_INTEGRATION_COHORT_NAMES;
  const { selection, ...shared } = resultsFor(names, true, 'full');
  const results = { ...shared, speech_integration: { result: 'success' } };
  const validate = (current, cohorts = names, oauth = true) =>
    validateIosTestExecutionResults(current, cohorts, oauth, 'integration');
  assert.equal(validate(results).scope, 'hosted-integration');
  for (const job of Object.keys(results))
    for (const result of ['failure', 'cancelled', 'skipped'])
      assert.throws(
        () => validate({ ...results, [job]: { result } }),
        new RegExp(job + ' expected success'),
      );
  assert.throws(() => validate({ ...results, selection }), /Unexpected integration job results/);
  assert.throws(() => validate(results, names.slice(1)), /every cohort without a UI test/);
  assert.throws(() => validate(results, names, false), /requires OAuth/);
});

test('a focused selection explicitly skips unused configurations and OAuth jobs', () => {
  const selected = ['backup'];
  const results = resultsFor(selected, false);

  assert.doesNotThrow(() => validateIosTestExecutionResults(results, selected, false, 'pr'));
  assert.throws(
    () =>
      validateIosTestExecutionResults(
        { ...results, debug_products: { result: 'success' } },
        selected,
        false,
        'pr',
      ),
    /debug_products expected skipped/,
  );
});

test('selection, every selected producer and executor fail closed when failed, cancelled, skipped or missing', () => {
  const selected = ['backup'];
  const successful = resultsFor(selected, false);

  for (const job of [
    'selection',
    'plan',
    'production_validation',
    'release_products',
    'release_execution',
  ]) {
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      const current = structuredClone(successful);
      if (result === undefined) delete current[job];
      else current[job].result = result;

      assert.throws(
        () => validateIosTestExecutionResults(current, selected, false, 'pr'),
        new RegExp(job + ' expected success'),
      );
    }
  }
});

test('invalid selections, inconsistent OAuth and unexpected job results are rejected', () => {
  const selected = ['backup'];
  const results = resultsFor(selected, false);

  for (const selection of [[], ['unknown'], ['backup', 'backup']])
    assert.throws(() => validateIosTestExecutionResults(results, selection, false, 'pr'));
  assert.throws(() => validateIosTestExecutionResults(results, selected, 'false', 'pr'));
  assert.throws(() => validateIosTestExecutionResults(results, selected, false, 'unknown'));
  assert.throws(() =>
    validateIosTestExecutionResults(
      { ...results, unexpected: { result: 'skipped' } },
      selected,
      false,
      'pr',
    ),
  );
});

test('Full requires the exact complete cohort inventory and the separate OAuth execution', () => {
  const selected = ['core-ui'];
  const partial = resultsFor(selected, true, 'full');
  assert.throws(
    () => validateIosTestExecutionResults(partial, selected, true, 'full'),
    /Full validation requires the canonical complete cohort inventory/,
  );

  const missingOAuth = resultsFor(IOS_TEST_COHORT_NAMES, false, 'full');
  assert.throws(
    () => validateIosTestExecutionResults(missingOAuth, IOS_TEST_COHORT_NAMES, false, 'full'),
    /Full validation requires OAuth/,
  );
});

test('Full and Candidate require the serialized Keychain authentication job to succeed', () => {
  for (const validationTier of ['full', 'candidate']) {
    const selected = IOS_TEST_COHORT_NAMES;
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      const current = resultsFor(selected, true, validationTier);
      if (result === undefined) delete current.authentication;
      else current.authentication.result = result;

      assert.throws(
        () => validateIosTestExecutionResults(current, selected, true, validationTier),
        /authentication expected success/,
      );
    }
  }
});

// A passing XCTest report cannot override the enclosing job's hard-limit cancellation.
test('Questions cancellation still fails completeness after all method reports passed', () => {
  const selected = ['questions-conversation', 'questions-accessibility'];
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    const results = resultsFor(selected, false);
    if (result === undefined) delete results.release_execution;
    else results.release_execution.result = result;
    assert.throws(
      () => validateIosTestExecutionResults(results, selected, false, 'pr'),
      /release_execution expected success/,
    );
  }
});

// Successful method receipts cannot turn a failed or cancelled enclosing Health workflow into a pass.
test('Health leaves require the selected Debug execution and producer to complete successfully', () => {
  const selected = ['health-observations', 'health-recovery'];
  const successful = resultsFor(selected, false);
  assert.doesNotThrow(() => validateIosTestExecutionResults(successful, selected, false, 'pr'));
  for (const job of ['debug_products', 'debug_execution'])
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      const results = structuredClone(successful);
      if (result === undefined) delete results[job];
      else results[job].result = result;
      assert.throws(
        () => validateIosTestExecutionResults(results, selected, false, 'pr'),
        new RegExp(job + ' expected success'),
      );
    }
});
