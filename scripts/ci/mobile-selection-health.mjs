import { evaluateMainHostRecovery } from './swift-host-recovery.mjs';

const SCHEMA_VERSION = 1;
export const HEALTH_ARTIFACT = 'ci-mobile-selection-health';
const LISTED_RUNS = 40;
const MOBILE_RUNS = 10;
const SELECTION_JOB = 'Select Unit Test scope';
const MAIN_JOB = /^mobile_shard_\d+ \/ |\/ Mobile shadow selection pilot$/;

const missKey = ({ sha, test }) => `${sha}\0${test}`;

/** Compare a complete main run with the tests that selection would have run at that revision. */
export function findMissedFailures({ prediction, results, revision, runId, pullRequestPlan }) {
  const failed = [...new Set(results?.failedTests ?? [])].sort();
  const misses = [];
  for (const test of failed) {
    const action = pullRequestPlan?.mode === 'selected' && pullRequestPlan.tests[test]?.action;
    // An incomplete prediction selects every test, so it cannot miss one.
    const unpredicted = prediction?.complete === true && !prediction.affected.has(test);
    if (action === 'reuse' || action === 'skip' || unpredicted)
      misses.push({ sha: revision, test, kind: action || 'skip', runId });
  }
  return { complete: results?.complete === true, failed, misses };
}

function validState(state) {
  return (
    state?.schemaVersion === SCHEMA_VERSION &&
    Array.isArray(state.misses) &&
    state.misses.every((miss) => miss?.sha && miss.test)
  );
}

function openMisses(states, qualification) {
  const corrected = new Set((qualification?.corrections ?? []).map(missKey));
  const open = new Map();
  for (const state of states)
    for (const miss of state.misses)
      if (!corrected.has(missKey(miss))) open.set(missKey(miss), miss);
  return [...open.values()];
}

/**
 * Carry every open miss into the next main record. A later green run never clears one: only a
 * qualification that names the miss and its corrected evidence does. Lost history counts as a miss.
 */
export function nextHealthState({
  previous,
  unaudited = [],
  comparison,
  qualification,
  revision,
  runId,
}) {
  const states = previous.filter(validState);
  const misses = openMisses(states, qualification);
  const lost = previous.length !== states.length || (qualification && !states.length);
  if (lost) misses.push({ sha: revision, test: '*', kind: 'history-unavailable', runId });
  // Nobody compared these failures, so any of them may be one that selection would have missed.
  const unread = qualification
    ? unaudited.map((run) => ({ ...run, test: '*', kind: 'unaudited-failure' }))
    : [];
  const corrected = new Set((qualification?.corrections ?? []).map(missKey));
  const known = new Set(misses.map(missKey));
  for (const miss of [...unread, ...comparison.misses])
    if (!known.has(missKey(miss)) && !corrected.has(missKey(miss))) misses.push(miss);
  return {
    schemaVersion: SCHEMA_VERSION,
    revision,
    runId,
    qualification: qualification?.digest ?? null,
    complete: comparison.complete,
    failed: comparison.failed,
    misses,
  };
}

/** Reduce a main run to one outcome, or null when it did not need the mobile suite. */
export function mainRunObservation(run, jobs) {
  const at = { runId: run.id, headSha: run.head_sha, createdAt: run.created_at };
  const observed = (conclusion, mobileFailed = true) => ({
    ...at,
    conclusion,
    mobileFailed,
    completedAt: run.updated_at,
  });
  // A first attempt in progress has no result yet; a rerun hides the result that it replaces.
  if (run.status !== 'completed')
    return run.run_attempt === 1 ? null : observed('rerun-in-progress');
  const mobile = jobs.filter((job) => MAIN_JOB.test(job.name) && job.conclusion !== 'skipped');
  const shards = mobile.filter((job) => job.name.startsWith('mobile_shard_'));
  if (!shards.length) {
    const notNeeded = jobs.some((job) => /^mobile_shard_1\b/.test(job.name)) && !mobile.length;
    const selected = jobs.some((job) => job.name === SELECTION_JOB && job.conclusion === 'success');
    // A run that stopped before it started its shards may hide a failure.
    return run.conclusion === 'success' || (notNeeded && selected)
      ? null
      : observed(run.conclusion ?? 'unknown');
  }
  const failed = shards.find((job) => job.conclusion !== 'success');
  if (failed) return observed(failed.conclusion);
  // The audit must have passed as well, because an unread comparison could hold a miss.
  const audited = mobile.some((job) => !shards.includes(job) && job.conclusion === 'success');
  return observed(audited ? 'success' : 'not-audited', false);
}

/** Read main's newest mobile results without skipping a run that could contradict them. */
export async function readMainHistory(evidence, excludedRunId) {
  const history = { observations: [], states: [], unaudited: [] };
  for (const run of await evidence.mainRuns(LISTED_RUNS, { excludedRunId, unfinished: true })) {
    if (history.observations.length === MOBILE_RUNS) break;
    const observation = mainRunObservation(run, await evidence.jobs(run));
    if (!observation) continue;
    history.observations.push(observation);
    const state = await evidence.artifact(run, HEALTH_ARTIFACT, 'health.json');
    if (state) history.states.push(state);
    else if (observation.mobileFailed) history.unaudited.push({ sha: run.head_sha, runId: run.id });
  }
  return history;
}

/** Allow selection only while main passes and its records hold no uncorrected missed failure. */
export function selectionHealth({ observations, states, qualification, isAncestor }) {
  if (!states.length || !states.every(validState))
    return { healthy: false, reason: 'main-history-unavailable' };
  const [miss] = openMisses(states, qualification);
  if (miss)
    return { healthy: false, reason: `missed-failure sha=${miss.sha} test=${miss.test}`, miss };
  if (!states.some((state) => state.complete && state.qualification === qualification.digest))
    return { healthy: false, reason: 'qualification-not-seen-on-main' };
  // Each failure needs its own later pass; one pass can contain some failed commits and lack others.
  const passes = observations.filter(({ conclusion }) => conclusion === 'success');
  const failures = observations.filter(({ conclusion }) => conclusion !== 'success');
  for (const failure of failures.length ? failures : [null]) {
    const main = evaluateMainHostRecovery(failure ? [failure, ...passes] : passes, { isAncestor });
    if (!main.healthy)
      return { healthy: false, reason: `main-${main.reason} sha=${main.failedSha ?? 'unknown'}` };
  }
  return { healthy: true, reason: 'healthy' };
}
