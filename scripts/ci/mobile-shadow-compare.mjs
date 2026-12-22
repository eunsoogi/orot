import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSelectorVersion } from './mobile-selector-version.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const REQUIRED_QUALIFYING_PAIRED_RUNS = 200;

function toPosixRelative(absOrRel, repoRoot = REPO_ROOT) {
  const abs = resolve(repoRoot, absOrRel);
  return relative(repoRoot, abs).split('\\').join('/');
}

/**
 * Strip all test stdout, stderr, failure messages, assertion diffs, and fixture data
 * from a Jest `--json` output, retaining only repo-relative test paths, pass/fail
 * status, and runtime durations for shadow comparison.
 */
export function sanitizeJestResults(jestJson, repoRoot = REPO_ROOT) {
  if (!jestJson || !Array.isArray(jestJson.testResults)) {
    return {
      complete: false,
      totalSuites: 0,
      passedTests: [],
      failedTests: [],
      durationMs: 0,
    };
  }
  const passedTests = [];
  const failedTests = [];
  let durationMs = 0;

  for (const suite of jestJson.testResults) {
    if (!suite || typeof suite.name !== 'string') continue;
    const relPath = toPosixRelative(suite.name, repoRoot);
    const elapsed =
      Number.isFinite(suite.endTime) && Number.isFinite(suite.startTime)
        ? Math.max(0, suite.endTime - suite.startTime)
        : 0;
    durationMs += elapsed;
    if (suite.status === 'passed') passedTests.push(relPath);
    else failedTests.push(relPath);
  }

  return {
    complete: jestJson.numTotalTestSuites > 0 && jestJson.testResults.length > 0,
    totalSuites: passedTests.length + failedTests.length,
    passedTests: [...new Set(passedTests)].sort(),
    failedTests: [...new Set(failedTests)].sort(),
    durationMs,
  };
}

/** Merge sanitized Jest results from multiple mobile shards into one authoritative run summary. */
export function mergeAuthoritativeShardResults(shardResults, expectedShardCount = 3) {
  const validShards = (shardResults ?? []).filter((s) => s && s.complete === true);
  const passed = new Set();
  const failed = new Set();
  let durationMs = 0;

  for (const shard of validShards) {
    durationMs += shard.durationMs ?? 0;
    for (const t of shard.passedTests ?? []) passed.add(t);
    for (const t of shard.failedTests ?? []) failed.add(t);
  }
  for (const t of failed) passed.delete(t);

  return {
    complete: validShards.length === expectedShardCount && passed.size + failed.size > 0,
    completedShards: validShards.length,
    expectedShards: expectedShardCount,
    totalSuites: passed.size + failed.size,
    passedTests: [...passed].sort(),
    failedTests: [...failed].sort(),
    durationMs,
  };
}

/**
 * Compare a shadow selector plan and its same-PR pass reuse proposal against the
 * authoritative full-suite execution result. Incomplete comparisons are excluded
 * from the 200-run qualifying sample.
 */
export function compareShadowWithAuthoritative({
  shadowPlan,
  authoritativeResult,
  prNumber = null,
  headSha = null,
}) {
  const incompleteReasons = [];
  if (!shadowPlan || shadowPlan.complete !== true) incompleteReasons.push('shadow-plan-incomplete');
  if (!authoritativeResult || authoritativeResult.complete !== true) {
    incompleteReasons.push('authoritative-run-incomplete');
  }
  if (incompleteReasons.length > 0) {
    return {
      schemaVersion: 1,
      comparisonStatus: 'incomplete',
      qualifying: false,
      incompleteReasons,
      prNumber,
      headSha: headSha ?? shadowPlan?.headSha ?? null,
      fullTestingRequired: true,
      falseNegatives: [],
      selectionFalseNegatives: [],
      reuseFalseNegatives: [],
    };
  }

  const selectedSet = new Set(shadowPlan.selectedTests ?? []);
  const reuseSkippedSet = new Set(shadowPlan.samePrReuse?.proposedReuseSkippedTests ?? []);
  const actualFailedTests = [...new Set(authoritativeResult.failedTests ?? [])].sort();

  const selectionFalseNegatives = actualFailedTests.filter((t) => !selectedSet.has(t));
  const reuseFalseNegatives = actualFailedTests.filter((t) => reuseSkippedSet.has(t));
  const falseNegatives = [...new Set([...selectionFalseNegatives, ...reuseFalseNegatives])].sort();

  return {
    schemaVersion: 1,
    comparisonStatus: 'completed',
    qualifying: true,
    selectorVersion: shadowPlan.selectorVersion ?? null,
    prNumber,
    headSha: headSha ?? shadowPlan.headSha ?? null,
    baseSha: shadowPlan.baseSha ?? null,
    mapCommitSha: shadowPlan.mapCommitSha ?? null,
    mode: shadowPlan.mode,
    fallbackReasons: shadowPlan.fallbackReasons ?? [],
    unresolvedInputs: shadowPlan.unresolvedInputs ?? [],
    totalTests: shadowPlan.totalTests,
    selectedCount: shadowPlan.selectedCount,
    selectedFraction: shadowPlan.selectedFraction,
    directReaderCount: shadowPlan.directReaderCount ?? 0,
    reasonCounts: shadowPlan.reasonCounts ?? {},
    authoritativeTotalSuites: authoritativeResult.totalSuites,
    authoritativeFailedCount: actualFailedTests.length,
    authoritativeDurationMs: authoritativeResult.durationMs,
    selectorDurationMs: shadowPlan.durationMs ?? 0,
    samePrReuseProposedCount: reuseSkippedSet.size,
    selectionFalseNegatives,
    reuseFalseNegatives,
    falseNegatives,
    hasFalseNegative: falseNegatives.length > 0,
    fullTestingRequired: true,
  };
}

/**
 * Evaluate whether the accumulated paired PR comparison ledger satisfies AC3:
 * at least 200 completed paired PR runs with zero missed failures.
 * Any single false negative keeps full testing mandatory until fixed and re-qualified.
 * Only comparisons made by `selectorVersion` count: a fix starts a new sample, so neither clean runs
 * nor misses of an earlier selector describe the current one.
 */
export function evaluatePilotReadiness(
  records,
  {
    requiredCompletedRuns = REQUIRED_QUALIFYING_PAIRED_RUNS,
    selectorVersion = resolveSelectorVersion(),
  } = {},
) {
  const completed = [];
  let excludedIncompleteCount = 0;
  let excludedOtherSelectorCount = 0;
  let totalFalseNegatives = 0;
  const failedComparisonShas = [];

  for (const record of records ?? []) {
    if (!record || record.comparisonStatus !== 'completed' || record.qualifying !== true) {
      excludedIncompleteCount += 1;
      continue;
    }
    // A record without a version predates versioning and cannot be attributed to this selector.
    if (!selectorVersion || record.selectorVersion !== selectorVersion) {
      excludedOtherSelectorCount += 1;
      continue;
    }
    completed.push(record);
    const missCount = Array.isArray(record.falseNegatives) ? record.falseNegatives.length : 0;
    if (missCount > 0) {
      totalFalseNegatives += missCount;
      failedComparisonShas.push(record.headSha ?? 'unknown');
    }
  }

  const reason =
    totalFalseNegatives > 0
      ? 'false-negative-detected'
      : completed.length < requiredCompletedRuns
        ? 'insufficient-qualifying-runs'
        : 'qualified-zero-false-negatives';
  const readyForSelection = reason === 'qualified-zero-false-negatives';
  return {
    readyForSelection,
    fullTestingRequired: !readyForSelection,
    reason,
    selectorVersion,
    completedRuns: completed.length,
    requiredCompletedRuns,
    excludedIncompleteCount,
    excludedOtherSelectorCount,
    totalFalseNegatives,
    failedComparisonShas,
  };
}
