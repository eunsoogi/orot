import { fileURLToPath } from 'node:url';
import {
  HEALTH_ARTIFACT,
  mainRunObservation,
  selectionHealth,
} from './mobile-selection-health.mjs';
import { mobileTestInputs, runtimeIdentity } from './mobile-selection-inputs.mjs';
import {
  completeRunReason,
  planMobileTests,
  predictAffectedTests,
} from './mobile-selection-plan.mjs';
import { readGitFileAtRevision, runGitUnifiedZeroDiff } from './mobile-test-diff-parser.mjs';
import { resolveCurrentToolchainVersions } from './mobile-test-map-collector.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const HISTORY_RUNS = 10;

/** Predict from `map` over exact `[from, to]` revisions of this checkout. */
export function predict(map, comparisons, inputs) {
  return predictAffectedTests({
    map,
    inputs,
    comparisons: comparisons.map(([from, to]) => ({
      from,
      to,
      diffEntries: runGitUnifiedZeroDiff(from, to, ROOT),
    })),
    currentVersions: resolveCurrentToolchainVersions(ROOT),
    readFileAtRev: (sha, path) => readGitFileAtRevision(sha, path, ROOT),
  });
}

async function mainHealth(evidence, qualification) {
  const runs = await evidence.mainRuns(HISTORY_RUNS);
  const observations = [];
  const states = [];
  for (const run of runs) {
    const observation = mainRunObservation(run, await evidence.jobs(run));
    if (!observation) continue;
    observations.push(observation);
    const state = await evidence.artifact(run, HEALTH_ARTIFACT, 'health.json');
    if (state) states.push(state);
  }
  return selectionHealth({ observations, states, qualification, isAncestor: evidence.isAncestor });
}

/** Collect every condition for a selected run. The first missing one runs the complete suite. */
export async function decidePlan({
  env,
  payload,
  tests,
  qualification,
  evidence,
  readInputs = mobileTestInputs,
  predictTests = predict,
}) {
  const completeReason =
    completeRunReason({
      eventName: env.GITHUB_EVENT_NAME,
      payload,
      runAttempt: env.GITHUB_RUN_ATTEMPT,
      force: env.OROT_FULL_MOBILE_TESTS,
    }) ?? (qualification.selection ? null : qualification.reason);
  if (completeReason) return planMobileTests({ tests, completeReason });
  try {
    const source = evidence();
    const health = await mainHealth(source, qualification);
    if (!health.healthy) return planMobileTests({ tests, completeReason: health.reason });
    const { number, base, head } = payload.pull_request;
    const map = await source.mainMap(base.sha);
    if (!map) return planMobileTests({ tests, completeReason: 'map-unavailable' });
    const inputs = readInputs({
      root: ROOT,
      baseSha: base.sha,
      runtime: runtimeIdentity(env),
    });
    const prediction = predictTests(
      map,
      [
        [map.commitSha, env.GITHUB_SHA],
        [base.sha, head.sha],
      ],
      inputs,
    );
    const priorPasses = qualification.reuse
      ? await source.priorPasses({ prNumber: number, branch: head.ref, runId: env.GITHUB_RUN_ID })
      : [];
    return planMobileTests({ tests, prediction, inputs, priorPasses, reuse: qualification.reuse });
  } catch (error) {
    process.stderr.write(`Mobile selection evidence failed: ${error.message}\n`);
    return planMobileTests({ tests, completeReason: 'evidence-unavailable' });
  }
}
