import { evaluateMainHostRecovery } from './swift-host-recovery.mjs';

const SCHEMA_VERSION = 1;
export const HEALTH_ARTIFACT = 'ci-mobile-selection-health';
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
export function nextHealthState({ previous, comparison, qualification, revision, runId }) {
  const states = previous.filter(validState);
  const misses = openMisses(states, qualification);
  const lost = previous.length !== states.length || (qualification && !states.length);
  if (lost) misses.push({ sha: revision, test: '*', kind: 'history-unavailable', runId });
  const known = new Set(misses.map(missKey));
  misses.push(...comparison.misses.filter((miss) => !known.has(missKey(miss))));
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

/** Reduce a main run to one outcome; a run without mobile jobs proves nothing. */
export function mainRunObservation(run, jobs) {
  const mobile = jobs.filter((job) => MAIN_JOB.test(job.name) && job.conclusion !== 'skipped');
  if (!mobile.some((job) => job.name.startsWith('mobile_shard_'))) return null;
  const failed = mobile.find((job) => job.conclusion !== 'success');
  // The audit must have run as well, because an unread failure could be a missed one.
  const audited = mobile.some((job) => !job.name.startsWith('mobile_shard_'));
  return {
    runId: run.id,
    headSha: run.head_sha,
    conclusion: failed?.conclusion ?? (audited ? 'success' : 'not-audited'),
    completedAt: run.updated_at,
    createdAt: run.created_at,
  };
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
  const main = evaluateMainHostRecovery(observations, { isAncestor });
  return main.healthy
    ? { healthy: true, reason: 'healthy' }
    : { healthy: false, reason: `main-${main.reason} sha=${main.failedSha ?? 'unknown'}` };
}
