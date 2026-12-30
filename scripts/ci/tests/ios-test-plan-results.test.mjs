import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  IOS_INTEGRATION_COHORT_NAMES,
  IOS_TEST_COHORT_NAMES,
} from '../ios-test-execution-plan.mjs';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import {
  aggregate as run,
  artifact,
  planReports as reports,
} from './support/ios-plan-report-fixtures.mjs';

test('the actual aggregation CLI requires every feature report and all Korean fixture attachments', (t) => {
  const { root } = reports(t);
  const outcome = run(root);
  assert.equal(outcome.status, 0, outcome.stderr);
  const result = JSON.parse(readFileSync(join(root, 'complete.json'), 'utf8'));
  assert.equal(result.observations.length, 339);
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.validationTier, 'full');
  assert.equal(result.oauthRequired, true);
  assert.equal(result.authenticationObservations.length, 2);
  assert.equal(result.authenticationEvidence.biometricAuthorizationInputs, 1);
  assert.equal(new Set(result.observations.map((entry) => entry.identifier)).size, 339);
  assert.deepEqual(result.selectedCohorts, IOS_TEST_COHORT_NAMES);
  assert.deepEqual(result.executedCohorts, IOS_TEST_COHORT_NAMES);
  assert.deepEqual(result.notSelectedCohorts, []);
  assert.deepEqual(result.notExecutedCohorts, []);
  assert.equal(
    JSON.parse(readFileSync(join(root, 'speech-accuracy.json'), 'utf8')).cases.length,
    3,
  );
});

test('selected aggregation accepts exactly the affected reports and records every skipped cohort', (t) => {
  const selected = [
    'questions-review',
    'questions-conversation',
    'questions-accessibility',
    'questions-literature',
  ];
  const { root } = reports(t, selected);
  const outcome = run(root, selected, 'pr', false);

  assert.equal(outcome.status, 0, outcome.stderr);
  const result = JSON.parse(readFileSync(join(root, 'complete.json'), 'utf8'));
  assert.deepEqual(result.selectedCohorts, selected);
  assert.equal(result.validationTier, 'pr');
  assert.equal(result.oauthRequired, false);
  assert.deepEqual(result.executedCohorts, selected);
  assert.deepEqual(
    result.notSelectedCohorts,
    IOS_TEST_COHORT_NAMES.filter((name) => !selected.includes(name)),
  );
  assert.deepEqual(result.notExecutedCohorts, []);
  assert.equal(
    result.observations.length,
    iosTestCohortTasks('questions').flatMap((task) => task.identifiers).length,
  );
});

test('the Speech evidence verifier runs only when the Speech cohort is selected', (t) => {
  const selected = ['speech'];
  const { root } = reports(t, selected);
  const outcome = run(root, selected, 'pr', false);

  assert.equal(outcome.status, 0, outcome.stderr);
  const result = JSON.parse(readFileSync(join(root, 'complete.json'), 'utf8'));
  assert.deepEqual(result.selectedCohorts, selected);
  assert.equal(result.observations.length, 9);
  assert.equal(
    JSON.parse(readFileSync(join(root, 'speech-accuracy.json'), 'utf8')).cases.length,
    3,
  );
});

test('Full result artifacts require all cohorts and the OAuth suite', (t) => {
  const partial = ['core-ui'];
  const partialReports = reports(t, partial);
  assert.notEqual(run(partialReports.root, partial, 'full', true).status, 0);

  const fullReports = reports(t);
  assert.notEqual(run(fullReports.root, IOS_TEST_COHORT_NAMES, 'full', false).status, 0);
});

test('candidate result artifacts retain their tier and require the complete suite', (t) => {
  const candidateReports = reports(t);
  const candidate = run(candidateReports.root, IOS_TEST_COHORT_NAMES, 'candidate', true);
  assert.equal(candidate.status, 0, candidate.stderr);
  const complete = JSON.parse(readFileSync(join(candidateReports.root, 'complete.json'), 'utf8'));
  assert.equal(complete.validationTier, 'candidate');

  const partialReports = reports(t, ['core-ui']);
  assert.notEqual(run(partialReports.root, ['core-ui'], 'candidate', true).status, 0);
});

test('daily integration results require every cohort without a UI, Speech and Keychain evidence', (t) => {
  const names = IOS_INTEGRATION_COHORT_NAMES;
  const daily = reports(t, names);
  const outcome = run(daily.root, names, 'integration', true);
  assert.equal(outcome.status, 0, outcome.stderr);
  const complete = JSON.parse(readFileSync(join(daily.root, 'complete.json'), 'utf8'));
  assert.equal(complete.validationTier, 'integration');
  assert.equal(complete.authenticationObservations.length, 2);
  assert.ok(
    complete.observations.every(({ identifier }) => !identifier.startsWith('OrotUITests/')),
  );

  const rejected = (change, selected = names, oauth = true) => {
    const current = reports(t, selected);
    change(current);
    assert.notEqual(run(current.root, selected, 'integration', oauth).status, 0);
  };
  const same = () => {};
  rejected(same, names.slice(1));
  rejected(same, names, false);
  rejected(({ attachments }) => rmSync(join(attachments, 'manifest.json')));
  rejected(({ authentication }) => rmSync(authentication, { recursive: true }));
  rejected(({ root }) => rmSync(join(root, artifact('isolation')), { recursive: true }));
});

for (const failure of [
  'missing-job',
  'unexpected-job',
  'stale-head',
  'repeated-case',
  'failed-case',
  'skipped-case',
  'cancelled-task',
  'missing-speech',
  'missing-authentication',
])
  test('full aggregation rejects ' + failure, (t) => {
    const { root, attachments, authentication } = reports(t);
    const reportPath = join(root, artifact('questions-accessibility'), 'results.json');
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    if (failure === 'missing-job')
      rmSync(join(root, artifact('questions-accessibility')), { recursive: true });
    if (failure === 'unexpected-job') mkdirSync(join(root, 'old-results'));
    if (failure === 'stale-head') report.sourceSha = 'b'.repeat(40);
    if (failure === 'repeated-case')
      report.tasks[0].observations[1] = report.tasks[0].observations[0];
    if (failure === 'failed-case') report.tasks[0].observations[0].result = 'Failed';
    if (failure === 'skipped-case') report.tasks[0].observations[0].result = 'Skipped';
    if (failure === 'cancelled-task') report.tasks[0].status = 'cancelled';
    if (failure === 'missing-speech') rmSync(join(attachments, 'manifest.json'));
    if (failure === 'missing-authentication') rmSync(authentication, { recursive: true });
    if (failure !== 'missing-job') writeFileSync(reportPath, JSON.stringify(report));
    assert.notEqual(run(root).status, 0);
    assert.equal(existsSync(join(root, 'complete.json')), false);
  });
