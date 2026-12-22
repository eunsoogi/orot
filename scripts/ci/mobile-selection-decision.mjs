import { fileURLToPath } from 'node:url';
import { affectedPaths } from './check-scope.mjs';
import { readMainHistory, selectionHealth } from './mobile-selection-health.mjs';
import { mobileTestInputs, runtimeIdentity } from './mobile-selection-inputs.mjs';
import {
  completeRunReason,
  planMobileTests,
  predictAffectedTests,
} from './mobile-selection-plan.mjs';
import { readGitFileAtRevision, runGitUnifiedZeroDiff } from './mobile-test-diff-parser.mjs';
import { resolveCurrentToolchainVersions } from './mobile-test-map-collector.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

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

/** Collect every condition for a selected run. The first missing one runs the complete suite. */
export async function decidePlan({
  env,
  payload,
  tests,
  qualification,
  evidence,
  readChanges = affectedPaths,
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
    // The comparison shared by all workflows rejects stacked bases, shared inputs and partial diffs.
    const changes = readChanges(env.GITHUB_EVENT_NAME, payload);
    if (changes.mode !== 'affected')
      return planMobileTests({ tests, completeReason: changes.reason });
    const source = evidence();
    const { observations, states } = await readMainHistory(source);
    const { isAncestor } = source;
    const health = selectionHealth({ observations, states, qualification, isAncestor });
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
