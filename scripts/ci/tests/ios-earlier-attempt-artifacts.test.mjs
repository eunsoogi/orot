import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { artifactAttempt } from '../ios-run-artifact.mjs';
import { IOS_TEST_COHORT_NAMES, iosTestExecutionPlan } from '../ios-test-execution-plan.mjs';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import { createIosTestProducts, verifyIosTestProducts } from '../ios-test-products.mjs';
import { verifyProductionReceipt } from '../ios-production-receipt-policy.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';
import { createProductFixture } from './ios-test-products-fixture.mjs';
import {
  aggregate,
  artifact,
  jobOutputs,
  planReports,
} from './support/ios-plan-report-fixtures.mjs';

const run = { GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '3' };

test('an artifact name gives its attempt only within this run', () => {
  assert.equal(artifactAttempt('ios-test-debug-products-12345-1', run), '1');
  assert.equal(artifactAttempt('ios-focused-execution-12345-3', run), '3');
  assert.throws(() => artifactAttempt('ios-test-debug-products-12345-4', run), /newer than/);
  assert.throws(() => artifactAttempt('ios-test-debug-products-99999-1', run), /not belong to run/);
  for (const name of [undefined, '', 'ios-test-debug-products', 'ios-x-12345-0', 'ios-x-12345-1\n'])
    assert.throws(() => artifactAttempt(name, run), /No earlier job of this run/);
});

test('a test job that runs alone in a later attempt accepts the earlier build of its run', async () => {
  const fixture = createProductFixture();
  try {
    const directory = fixture.artifact('earlier-attempt');
    const made = await createIosTestProducts('core', fixture.products, directory, fixture.env);
    const verify = (change = {}, profile = 'core') =>
      verifyIosTestProducts(profile, directory, made.archiveDigest, made.manifestDigest, {
        ...fixture.env,
        GITHUB_RUN_ATTEMPT: '2',
        OROT_IOS_PRODUCT_ARTIFACT: 'ios-focused-products-12345-1',
        ...change,
      });
    // Another commit, run, configuration, toolchain or attempt is refused with its reason.
    const refused = [
      [{ GITHUB_SHA: 'f'.repeat(40) }, /source\/run identity mismatch/],
      [{ GITHUB_RUN_ID: '12346' }, /does not belong to run 12346/],
      [
        { GITHUB_RUN_ID: '12346', OROT_IOS_PRODUCT_ARTIFACT: 'ios-focused-products-12346-1' },
        /provenance mismatch: runId$/,
      ],
      [{ EXPECTED_NODE_VERSION: '1.0.0' }, /provenance mismatch: toolchain$/],
      // The build ran again, so products of the first attempt no longer match.
      [{ OROT_IOS_PRODUCT_ARTIFACT: 'ios-focused-products-12345-2' }, /mismatch: attempt$/],
      [{ OROT_IOS_PRODUCT_ARTIFACT: 'ios-focused-products-12345-3' }, /newer than attempt 2/],
      [{ OROT_IOS_PRODUCT_ARTIFACT: '' }, /No earlier job of this run/],
    ];
    for (const [change, reason] of refused) await assert.rejects(verify(change), reason);
    await assert.rejects(verify({}, 'provider-data'), /provenance mismatch: .*configurationDigest/);
    assert.equal(existsSync(join(directory, 'verified-products')), false);
    assert.ok(existsSync(await verify()));
  } finally {
    fixture.dispose();
  }
});

test('missing products of an earlier attempt fail instead of passing without tests', async () => {
  const fixture = createProductFixture();
  try {
    await assert.rejects(
      verifyIosTestProducts('core', fixture.artifact('nothing'), 'a'.repeat(64), 'b'.repeat(64), {
        ...fixture.env,
        OROT_IOS_PRODUCT_ARTIFACT: 'ios-focused-products-12345-1',
      }),
      /ENOENT/,
    );
  } finally {
    fixture.dispose();
  }
  const [name, download, explain] = workflow('.github/actions/ios-run-artifact/action.yml').runs
    .steps;
  // The name is checked first, because an empty one would download every artifact of the run.
  assert.match(name.run, /ios-run-artifact\.mjs "\$ARTIFACT"/);
  assert.equal(download.with.name, '${{ inputs.name }}');
  assert.match(explain.run, /missing or expired/);
  for (const step of [name, download, explain]) assert.equal(step['continue-on-error'], undefined);
});

/** Give one cohort's report to another attempt, as the job of that attempt would have done. */
function moveReport(root, cohort, attempt) {
  const path = join(root, artifact(cohort).replace(/-1$/, `-${attempt}`));
  renameSync(join(root, artifact(cohort)), path);
  const file = join(path, 'results.json');
  const report = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...report, attempt: String(attempt) }));
}
const complete = (root) => JSON.parse(readFileSync(join(root, 'complete.json'), 'utf8'));
const debug = iosTestExecutionPlan().filter((entry) => entry.configuration === 'Debug');

test('the complete result joins a repeated test job with the finished jobs of earlier attempts', (t) => {
  const { root } = planReports(t);
  moveReport(root, 'core-ui', 2);
  const outcome = aggregate(root, IOS_TEST_COHORT_NAMES, 'full', true, { attempt: '2' });
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.equal(complete(root).attempt, '2');
  const planned = IOS_TEST_COHORT_NAMES.flatMap(iosTestCohortTasks);
  const count = planned.reduce((sum, { identifiers }) => sum + identifiers.length, 0);
  assert.equal(complete(root).observations.length, count);
});

test('the complete result refuses reports that no longer describe the newest products', (t) => {
  const { root } = planReports(t);
  // The Debug build ran again, but its test jobs left only their results of the first attempt.
  const rebuilt = { attempt: '2', jobs: jobOutputs({ debug: 2 }) };
  const stale = aggregate(root, IOS_TEST_COHORT_NAMES, 'full', true, rebuilt);
  assert.match(stale.stderr, /is older than its products/);
  for (const { cohort } of debug) moveReport(root, cohort, 2);
  const repeated = aggregate(root, IOS_TEST_COHORT_NAMES, 'full', true, rebuilt);
  assert.equal(repeated.status, 0, repeated.stderr);
});

test('the newest report decides, also when an earlier attempt had passed', (t) => {
  const { root } = planReports(t);
  const other = planReports(t);
  moveReport(other.root, 'core-ui', 2);
  const newer = artifact('core-ui').replace(/-1$/, '-2');
  renameSync(join(other.root, newer), join(root, newer));
  const file = join(root, newer, 'results.json');
  const report = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...report, passed: false }));
  const outcome = aggregate(root, IOS_TEST_COHORT_NAMES, 'full', true, { attempt: '2' });
  assert.match(outcome.stderr, /Missing, failed or stale/);
  assert.equal(existsSync(join(root, 'complete.json')), false);
});

test('Keychain evidence of an earlier attempt needs that attempt and its own products', (t) => {
  const { root } = planReports(t);
  const at = (jobs) => aggregate(root, IOS_TEST_COHORT_NAMES, 'full', true, { attempt: '3', jobs });
  assert.match(at(jobOutputs({ products: 2 })).stderr, /stale or incompatible/);
  assert.match(at({ ...jobOutputs(), authentication: {} }).stderr, /No earlier job of this run/);
  assert.equal(at(jobOutputs()).status, 0);
});

test('every producer passes on the exact name that it uploads', () => {
  const uploads = (steps) => steps.map((step) => step.with?.name).filter(Boolean);
  for (const [file, id, output] of [
    ['ios-test-products-build.yml', 'validation', 'artifact_name'],
    ['ios-oauth-build.yml', 'build', 'artifact_name'],
    ['ios-oauth-execution.yml', 'execution', 'receipt_artifact'],
    ['ios-production-validation.yml', 'defaults', 'defaults_artifact'],
    ['ios-production-validation.yml', 'validation', 'receipt_artifact'],
    ['ios-focused.yml', 'products', 'artifact_name'],
    ['ios-focused.yml', 'products', 'manifest_artifact'],
    ['ios-focused.yml', 'execution', 'evidence_artifact'],
    ['ios-candidate.yml', 'selection', 'artifact'],
  ]) {
    const { outputs, steps } = workflow('.github/workflows/' + file).jobs[id];
    assert.ok(uploads(steps).includes(outputs[output]), `${file} ${id} ${output}`);
    assert.ok(outputs[output].endsWith('-${{ github.run_id }}-${{ github.run_attempt }}'));
  }
});

test('a production receipt accepts signing defaults only from its own or an earlier attempt', () => {
  const env = { GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' };
  const digest = 'c'.repeat(64);
  const context = { sourceSha: env.GITHUB_SHA, runId: '123' };
  const receipt = (defaultsAttempt) => ({
    ...context,
    schemaVersion: 3,
    attempt: '2',
    profile: 'production',
    configuration: 'Debug',
    entry: 'index.js',
    flags: 'default',
    derivedData: 'apps/mobile/ios/build-production',
    inputDigest: digest,
    appArtifacts: { appBinarySha256: digest, infoPlistSha256: digest },
    obligations: {
      'production-app': 'passed',
      'foundation-models-production-boundary': 'passed',
      'simulator-keychain-defaults': 'passed',
    },
    defaultsEvidence: {
      schemaVersion: 1,
      passed: true,
      obligation: 'simulator-keychain-defaults',
      context: {
        ...context,
        attempt: defaultsAttempt,
        inputDigest: digest,
        signingInputDigest: digest,
        xcode: 'Xcode 27.2\nBuild version 27B52',
        sdk: '27.2',
        developerDirectory: '/Applications/Xcode_27.2.app/Contents/Developer',
      },
    },
  });
  const verify = (attempt) =>
    verifyProductionReceipt(receipt(attempt), env, { oauthRequired: false });
  for (const attempt of ['1', '2']) assert.equal(verify(attempt).attempt, '2');
  for (const attempt of ['3', '0', '', undefined]) assert.throws(() => verify(attempt), /defaults/);
});
