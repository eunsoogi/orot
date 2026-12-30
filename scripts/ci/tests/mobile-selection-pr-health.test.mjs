import assert from 'node:assert/strict';
import test from 'node:test';
import { collectReviewedSelection } from '../collect-mobile-qualification.mjs';
import { createEvidenceReader } from '../mobile-selection-evidence.mjs';
import { compareShadowWithAuthoritative } from '../mobile-shadow-compare.mjs';
import { sha, testPath } from './mobile-selection-fixtures.mjs';
import {
  PR_ANCHOR,
  PR_MISSED,
  PR_TESTS,
  prEvidenceFixture,
  prEvidenceSetup,
} from './mobile-pr-evidence-fixture.mjs';
import { decide, hosted, mainRun, qualify } from './mobile-selection-hosted-fixture.mjs';

const ALPHA = testPath('alpha');
const BETA = testPath('beta');
const HEAD = sha(400);

const report = compareShadowWithAuthoritative({
  shadowPlan: { complete: true, selectedTests: [ALPHA] },
  authoritativeResult: { complete: true, failedTests: [BETA], totalSuites: 2 },
  prNumber: 17,
  headSha: HEAD,
});
const misses = report.selectionFalseNegatives.map((name) => ({
  sha: report.headSha,
  test: name,
  kind: 'skip',
  runId: 3,
}));

test('an actual complete PR comparison miss immediately prevents the next selected run', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  github.evidence.readPrMisses = async () => ({ complete: true, misses, checkpoint: null });
  const next = await decide(github, qualification);
  assert.equal(next.mode, 'full');
  assert.equal(next.reason, `missed-failure sha=${HEAD} test=${BETA}`);
});

test('missing live PR evidence cannot authorize selection', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  github.evidence.readPrMisses = async () => ({
    complete: false,
    misses: [],
    checkpoint: null,
  });
  const plan = await decide(github, qualification);
  assert.equal(plan.mode, 'full');
  assert.equal(plan.reason, 'pr-comparison-history-unavailable');
});

test('main health carries the missed comparison after its artifact disappears', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  const checkpoint = {
    schemaVersion: 1,
    anchor: qualification.prEvidenceAnchor,
    observed: [{ runId: 3, headSha: HEAD, throughAttempt: 1 }],
  };
  github.evidence.readPrMisses = async () => ({ complete: true, misses, checkpoint });
  const saved = await mainRun(github, 3, { qualification });
  assert.deepEqual(saved.misses, misses);
  assert.deepEqual(saved.prEvidenceCheckpoint, checkpoint);
  github.evidence.readPrMisses = async (options) => {
    assert.deepEqual(options.checkpoint, checkpoint);
    return { complete: true, misses: [], checkpoint };
  };
  // A later green main, even with the earlier report no longer available, retains the miss.
  const green = await mainRun(github, 4, { qualification });
  assert.deepEqual(green.misses, misses);
  assert.equal(
    (await decide(github, qualification)).reason,
    `missed-failure sha=${HEAD} test=${BETA}`,
  );
});

test('the actual hosted reader binds a failed PR comparison to the next decision and green main audit', async () => {
  const prEvidence = prEvidenceFixture();
  const github = hosted({ prEvidence });
  const qualification = qualify({ prEvidenceAnchor: PR_ANCHOR });
  await mainRun(github, 1, { qualification: { ...qualification, selection: false } });
  await mainRun(github, 2, { qualification });
  const initial = await decide(github, qualification);
  assert.equal(initial.mode, 'selected', initial.reason);
  const { run } = prEvidence.add(401, { failed: [PR_MISSED] });
  const next = await decide(github, qualification);
  assert.equal(next.mode, 'full');
  assert.equal(next.reason, `missed-failure sha=${run.head_sha} test=${PR_MISSED}`);
  const saved = await mainRun(github, 3, { qualification });
  assert.equal(saved.misses[0].sha, run.head_sha);
  assert.equal(saved.misses[0].test, PR_MISSED);
  assert.equal(saved.prEvidenceCheckpoint.observed[0].throughAttempt, 1);
  // A later successful rerun cannot erase the missed failure from the earlier attempt.
  prEvidence.addAttempt(run, 2, { failed: [] });
  const green = await mainRun(github, 4, { qualification });
  assert.deepEqual(green.misses, saved.misses);
  assert.equal(green.prEvidenceCheckpoint.observed[0].throughAttempt, 2);
  assert.equal((await decide(github, qualification)).mode, 'full');
});

test('a newly collected qualification cannot certify an incomplete evidence frontier', async () => {
  const prEvidence = prEvidenceFixture();
  const evidence = createEvidenceReader({
    repository: 'eunsoogi/orot',
    readJson: prEvidence.readJson,
    download: prEvidence.download,
    now: prEvidence.now(),
  });
  const first = prEvidence.add(401, { failed: [PR_MISSED] });
  prEvidence.addAttempt(first.run, 2, { failed: [] });
  const other = prEvidence.add(403, { failed: [] });
  other.report.selectorVersion = 'b'.repeat(64);
  other.shadow.selectorVersion = 'b'.repeat(64);
  const draft = { ...PR_ANCHOR, reviewedThrough: new Date(prEvidence.now()).toISOString() };
  const checked = await collectReviewedSelection(evidence, draft);
  assert.equal(checked.complete, true);
  assert.deepEqual(checked.selection.comparisons, [[401, first.run.head_sha, 1]]);
  prEvidence.add(402, { noReport: true });
  const incomplete = await collectReviewedSelection(evidence, draft);
  assert.equal(incomplete.complete, false);
  assert.deepEqual(incomplete.selection.comparisons, checked.selection.comparisons);
});

test('a false incomplete full comparison cannot allow selection or consume the failed attempt', async () => {
  const prEvidence = prEvidenceFixture();
  const github = hosted({ prEvidence });
  const qualification = qualify({ prEvidenceAnchor: PR_ANCHOR });
  await mainRun(github, 1, { qualification: { ...qualification, selection: false } });
  await mainRun(github, 2, { qualification });
  const { run } = prEvidence.add(401, { incomplete: true, failed: [PR_MISSED] });
  const plan = await decide(github, qualification);
  assert.equal(plan.mode, 'full');
  assert.equal(plan.reason, 'pr-comparison-history-unavailable');
  const unproven = await mainRun(github, 3, { qualification });
  assert.equal(unproven.complete, false);
  assert.deepEqual(unproven.prEvidenceCheckpoint.observed, []);
  prEvidence.addAttempt(run, 2, { failed: [PR_MISSED] });
  const later = await mainRun(github, 4, { qualification });
  assert.equal(later.complete, false);
  assert.equal(later.misses[0].test, PR_MISSED);
  assert.deepEqual(later.prEvidenceCheckpoint.observed, []);
  assert.equal(
    (await decide(github, qualification)).reason,
    `missed-failure sha=${run.head_sha} test=${PR_MISSED}`,
  );
});

test('archived plans with and without the historical reuse count preserve positive full misses', async () => {
  for (const legacy of [true, false]) {
    const { github, read } = prEvidenceSetup();
    const { run, plan } = github.add(401, { failed: [PR_MISSED] });
    plan.counts = legacy
      ? { run: PR_TESTS.length, reuse: 0, skip: 0 }
      : { run: PR_TESTS.length, skip: 0 };
    const result = await read();
    assert.equal(result.complete, true);
    assert.equal(result.misses[0].sha, run.head_sha);
    assert.equal(result.misses[0].test, PR_MISSED);
  }
});

test('selected-only historical reuse is read-only and malformed archived provenance cannot checkpoint', async () => {
  for (const malformed of ['none', 'reuse-identity', 'counts', 'merge', 'plan']) {
    const { github, read } = prEvidenceSetup();
    const { run, plan } = github.add(401, { mode: 'selected', noReport: true });
    plan.tests[PR_TESTS[1]] = { action: 'reuse', runId: 99, headSha: sha(99) };
    plan.counts = { run: 1, reuse: 1, skip: PR_TESTS.length - 2 };
    if (malformed === 'reuse-identity') plan.tests[PR_TESTS[1]].headSha = 'unconfirmed';
    if (malformed === 'counts') plan.counts.reuse = 0;
    if (malformed === 'merge') github.commits.get(plan.revision).parents[1].sha = sha(99);
    if (malformed === 'plan') plan.tests = {};
    const result = await read();
    assert.equal(result.complete, malformed === 'none', malformed);
    assert.deepEqual(result.misses, []);
    assert.deepEqual(
      result.checkpoint.observed.map((entry) => entry.runId),
      malformed === 'none' ? [run.id] : [],
      malformed,
    );
  }
});
