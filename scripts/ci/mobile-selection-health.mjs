import {
  evaluateMainHostRecovery,
  MAX_RUNS_READ,
  mayContradict,
  RUNS_READ_TOGETHER,
} from './main-run-history.mjs';

import { mergePrMissCheckpoints } from './mobile-pr-miss-evidence.mjs';

const SCHEMA_VERSION = 1;
export const HEALTH_ARTIFACT = 'ci-mobile-selection-health';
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
  historyComplete = true,
  comparison,
  prEvidence,
  qualification,
  revision,
  runId,
}) {
  const states = previous.filter(validState);
  const misses = openMisses(states, qualification);
  const lost =
    previous.length !== states.length || (qualification && !(states.length && historyComplete));
  if (lost) misses.push({ sha: revision, test: '*', kind: 'history-unavailable', runId });
  // Nobody compared these failures, so any of them may be one that selection would have missed.
  const unread = qualification
    ? unaudited.map((run) => ({ ...run, test: '*', kind: 'unaudited-failure' }))
    : [];
  const corrected = new Set((qualification?.corrections ?? []).map(missKey));
  const known = new Set(misses.map(missKey));
  for (const miss of [...unread, ...comparison.misses, ...(prEvidence?.misses ?? [])]) {
    const key = missKey(miss);
    if (known.has(key) || corrected.has(key)) continue;
    misses.push(miss);
    known.add(key);
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    revision,
    runId,
    qualification: qualification?.digest ?? null,
    complete: comparison.complete && (prEvidence?.complete ?? true),
    failed: comparison.failed,
    misses,
    ...(prEvidence && { prEvidenceCheckpoint: prEvidence.checkpoint }),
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
    // A skipped matrix job is listed once, without the number of a shard.
    const notNeeded = jobs.some((job) => job.name.startsWith('mobile_shard_')) && !mobile.length;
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

/**
 * A newer push cancels an older run on purpose. With no shard failure there is nothing to compare, so
 * only a later pass must heal it. Any other lost result stays a miss until a qualification names it.
 */
function endedByNewerPush(run, jobs, newestPush) {
  return (
    run.event === 'push' &&
    run.conclusion === 'cancelled' &&
    run.id < newestPush &&
    jobs
      .filter((job) => MAIN_JOB.test(job.name))
      .every((job) => ['success', 'cancelled', 'skipped'].includes(job.conclusion))
  );
}

/**
 * Walk back from main's newest run until no unread run could contradict what was read. Skipped jobs
 * never close such a gap. `complete` is false when the search ends before it can prove that.
 */
export async function readMainHistory(evidence, { excludedRunId, auditing = false } = {}) {
  const history = { observations: [], states: [], unaudited: [], complete: false };
  const listed = await evidence.mainRuns();
  const newestPush = Math.max(0, ...listed.filter((r) => r.event === 'push').map(({ id }) => id));
  let unread = listed.filter((run) => run.id !== Number(excludedRunId));
  // An audit is recorded once and must not lose a miss, so it may read the whole list.
  const limit = auditing ? unread.length : MAX_RUNS_READ;
  let anchor = null;
  const contains = (newer, older) => older === newer || evidence.isAncestor(older, newer);
  const needed = () => unread.filter((run) => !anchor || mayContradict(run, anchor, contains));
  const read = async (run) => {
    const jobs = await evidence.jobs(run);
    const observation = mainRunObservation(run, jobs);
    const state = observation && (await evidence.artifact(run, HEALTH_ARTIFACT, 'health.json'));
    return { run, observation, state, outdated: endedByNewerPush(run, jobs, newestPush) };
  };
  for (let count = 0; count < limit;) {
    const batch = needed().slice(0, Math.min(RUNS_READ_TOGETHER, limit - count));
    if (!batch.length) break;
    unread = unread.filter((run) => !batch.includes(run));
    count += batch.length;
    for (const { run, observation, state, outdated } of await Promise.all(batch.map(read))) {
      if (!observation) continue;
      history.observations.push(observation);
      if (state) history.states.push(state);
      else if (observation.mobileFailed && !outdated)
        history.unaudited.push({ sha: run.head_sha, runId: run.id });
      // A record carries every miss that was visible when its run started. Selection needs a pass too.
      if (!anchor && state && (auditing || observation.conclusion === 'success'))
        anchor = { headSha: run.head_sha, completedAt: run.created_at };
    }
  }
  history.complete = anchor !== null && needed().length === 0;
  return history;
}

/**
 * Main records carry audited attempts as well as misses. All readable states participate, so a
 * concurrent audit or a later selector version cannot forget the evidence any one state observed.
 */
export async function readPrComparisonHistory(evidence, states, qualification, options = {}) {
  const checkpoints = states
    .map(({ prEvidenceCheckpoint }) => prEvidenceCheckpoint)
    .filter((checkpoint) => checkpoint != null);
  const checkpoint = mergePrMissCheckpoints(checkpoints);
  if (checkpoints.length && !checkpoint)
    throw new Error('PR comparison checkpoints have incompatible history');
  return evidence.readPrMisses({
    anchor: qualification?.prEvidenceAnchor ?? checkpoint?.anchor,
    checkpoint,
    ...options,
  });
}

/** Allow selection only while main passes and its records hold no uncorrected missed failure. */
export function selectionHealth({
  observations,
  states,
  complete,
  qualification,
  isAncestor,
  prEvidence,
}) {
  if (!states.length || !states.every(validState))
    return { healthy: false, reason: 'main-history-unavailable' };
  const [miss] = openMisses([...states, ...(prEvidence ? [prEvidence] : [])], qualification);
  if (miss)
    return { healthy: false, reason: `missed-failure sha=${miss.sha} test=${miss.test}`, miss };
  if (prEvidence && !prEvidence.complete)
    return { healthy: false, reason: 'pr-comparison-history-unavailable' };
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
  // An unread run may hold a failure, so a pass alone is not proof.
  return complete
    ? { healthy: true, reason: 'healthy' }
    : { healthy: false, reason: 'main-history-has-unread-runs' };
}
