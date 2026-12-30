import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const readWorkflow = (name) =>
  yaml.load(readFileSync(new URL('../../../.github/workflows/' + name, import.meta.url), 'utf8'));
const workflow = readWorkflow('ios-required-statuses.yml');
const status = workflow.jobs.status;
const checkCohorts = Object.fromEntries(
  status.strategy.matrix.include.map(({ check, cohorts }) => [check, cohorts]),
);

function evaluate(
  check,
  {
    selected,
    result,
    cohorts,
    invalid = false,
    deferred = false,
    metadata = false,
    reuse = 'skipped',
  },
) {
  const guard = status.steps[0];
  const outcome = spawnSync('/bin/bash', ['-c', guard.run], {
    encoding: 'utf8',
    env: {
      ...process.env,
      SELECTED: String(selected),
      EXECUTION_RESULT: result,
      SELECTED_COHORTS: JSON.stringify(cohorts),
      // The workflow matrix already supplies this field as JSON text.
      CHECK_COHORTS: checkCohorts[check],
      INVALID: String(invalid),
      NON_PROTECTED_CONTEXTS: String(deferred),
      METADATA_ONLY_EDIT: String(metadata),
      REUSE_RESULT: reuse,
      CHECK_NAME: check,
    },
  });
  return outcome;
}

test('affected domains require successful complete selected execution and unrelated domains retain their own result', () => {
  assert.equal(
    evaluate('Storage', { selected: true, result: 'success', cohorts: ['backup'] }).status,
    0,
  );
  assert.notEqual(
    evaluate('Storage', { selected: true, result: 'failure', cohorts: ['backup'] }).status,
    0,
  );
  assert.equal(
    evaluate('UI', { selected: true, result: 'failure', cohorts: ['backup'] }).status,
    0,
  );

  for (const cohort of [
    'questions-review',
    'questions-conversation',
    'questions-accessibility',
    'questions-literature',
  ])
    for (const result of ['failure', 'cancelled', 'skipped', ''])
      assert.notEqual(
        evaluate('Questions', { selected: true, result, cohorts: [cohort] }).status,
        0,
      );
  assert.notEqual(
    evaluate('Provider', {
      selected: true,
      result: 'success',
      cohorts: [
        'questions-review',
        'questions-conversation',
        'questions-accessibility',
        'questions-literature',
      ],
      invalid: true,
    }).status,
    0,
  );
});

test('empty ready selections pass only as explicit exclusions; drafts use a separate check name', () => {
  assert.equal(evaluate('UI', { selected: false, result: 'skipped', cohorts: [] }).status, 0);
  assert.notEqual(evaluate('UI', { selected: false, result: 'success', cohorts: [] }).status, 0);
  assert.notEqual(
    evaluate('UI', { selected: false, result: 'skipped', cohorts: ['provider'] }).status,
    0,
  );
  assert.equal(
    evaluate('UI', { selected: false, result: 'skipped', cohorts: ['provider'], deferred: true })
      .status,
    0,
  );
});

test('metadata edits require verified same-head ready evidence before any protected domain can pass', () => {
  for (const check of Object.keys(checkCohorts)) {
    assert.notEqual(
      evaluate(check, {
        selected: true,
        result: 'failure',
        cohorts: [],
        metadata: true,
        reuse: 'failure',
      }).status,
      0,
      `${check} must fail when reusable evidence is missing`,
    );
  }
  assert.equal(
    evaluate('Storage', {
      selected: true,
      result: 'success',
      cohorts: ['backup'],
      metadata: true,
      reuse: 'success',
    }).status,
    0,
  );
  assert.equal(
    evaluate('UI', {
      selected: true,
      result: 'success',
      cohorts: [],
      metadata: true,
      reuse: 'success',
    }).status,
    0,
    'A validated empty source selection still reports explicit exclusions',
  );
  assert.notEqual(
    evaluate('UI', {
      selected: true,
      result: 'success',
      cohorts: [],
      metadata: false,
      reuse: 'success',
    }).status,
    0,
  );
});

// Recording partitions inherit the original UI, stored-state and speech gates independently.
test('every recording leaf retains all original protected domain failure boundaries', () => {
  for (const cohort of ['recordings-controls', 'recordings-review', 'recordings-playback']) {
    for (const check of ['UI', 'Storage', 'Speech']) {
      assert.equal(
        evaluate(check, { selected: true, result: 'success', cohorts: [cohort] }).status,
        0,
      );
      for (const result of ['failure', 'cancelled', 'skipped', ''])
        assert.notEqual(evaluate(check, { selected: true, result, cohorts: [cohort] }).status, 0);
    }
  }
});

// Health's method split must keep each original domain sensitive to either independent leaf failing.
test('every Health leaf retains the original UI and Provider failure boundaries', () => {
  for (const cohort of ['health-observations', 'health-recovery'])
    for (const check of ['UI', 'Provider']) {
      assert.equal(
        evaluate(check, { selected: true, result: 'success', cohorts: [cohort] }).status,
        0,
      );
      for (const result of ['failure', 'cancelled', 'skipped', ''])
        assert.notEqual(evaluate(check, { selected: true, result, cohorts: [cohort] }).status, 0);
    }
});
