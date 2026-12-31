import { fileURLToPath } from 'node:url';
import { affectedPaths } from './check-scope.mjs';
import {
  readMainHistory,
  readPrComparisonHistory,
  selectionHealth,
} from './mobile-selection-health.mjs';
import { mobileTestInputs } from './mobile-selection-inputs.mjs';
import {
  completeRunReason,
  planMobileTests,
  predictAffectedTests,
} from './mobile-selection-plan.mjs';
import { readGitFileAtRevision, runGitUnifiedZeroDiff } from './mobile-test-diff-parser.mjs';
import { resolveCurrentToolchainVersions } from './mobile-test-map-collector.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Predict the tests that the change from `map` to `revision` affects. */
export function predict(map, revision, inputs) {
  return predictAffectedTests({
    map,
    inputs,
    revision,
    diffEntries: runGitUnifiedZeroDiff(map.commitSha, revision, ROOT, { direct: true }),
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
    const history = await readMainHistory(source);
    const { isAncestor } = source;
    const health = selectionHealth({ ...history, qualification, isAncestor });
    if (!health.healthy) return planMobileTests({ tests, completeReason: health.reason });
    const prEvidence = await readPrComparisonHistory(source, history.states, qualification, {
      excludedRunId: env.GITHUB_RUN_ID,
    });
    const comparisonHealth = selectionHealth({ ...history, qualification, isAncestor, prEvidence });
    if (!comparisonHealth.healthy)
      return planMobileTests({ tests, completeReason: comparisonHealth.reason });
    const { base } = payload.pull_request;
    const map = await source.mainMap(base.sha);
    if (!map) return planMobileTests({ tests, completeReason: 'map-unavailable' });
    const inputs = readInputs({ root: ROOT });
    const prediction = predictTests(map, env.GITHUB_SHA, inputs);
    return planMobileTests({ tests, prediction });
  } catch (error) {
    process.stderr.write(`Mobile selection evidence failed: ${error.message}\n`);
    return planMobileTests({ tests, completeReason: 'evidence-unavailable' });
  }
}
