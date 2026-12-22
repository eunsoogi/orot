import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evaluatePilotReadiness } from './mobile-shadow-compare.mjs';

export const QUALIFICATION_PATH = 'scripts/ci/mobile-selection-qualification.json';
const SCHEMA_VERSION = 1;
const MAX_COLLECTION_RATIO = 2;
const MIN_COLLECTION_RUNS = 5;
const SHA = /^[a-f0-9]{40}$/;
const ISSUE_LINK = /^https:\/\/github\.com\/eunsoogi\/orot\/issues\/\d+#issuecomment-\d+$/;

// Comparisons describe the code that made them. Changing one of these files restarts its count.
export const SELECTION_SOURCES = Object.freeze([
  'scripts/ci/mobile-shadow-selector.mjs',
  'scripts/ci/mobile-test-diff-parser.mjs',
  'scripts/ci/mobile-test-map-collector.mjs',
  'scripts/jest/test-map-environment.cjs',
  'scripts/jest/test-map-support.cjs',
]);
export const REUSE_SOURCES = Object.freeze([
  'scripts/ci/mobile-selection-inputs.mjs',
  'scripts/ci/runtime-test-import-syntax.mjs',
  'scripts/ci/runtime-test-imports.mjs',
  'scripts/ci/runtime-test-paths.mjs',
  'scripts/ci/runtime-test-tokenizer.mjs',
  'scripts/ci/runtime-test-workspace.mjs',
]);

export function sourceDigest(sources, read = (path) => readFileSync(path, 'utf8')) {
  const hash = createHash('sha256');
  for (const path of sources) hash.update(`${path}\0${read(path)}\0`);
  return hash.digest('hex');
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Rows are `[runId, headSha, missedCount, proposedReuseCount]`; reruns of one run stay one
 * comparison. A comparison that proposed no reuse says nothing about reuse.
 */
function readiness(rows, { needsProposal = false } = {}) {
  if (!Array.isArray(rows)) return { ready: false, reason: 'comparisons-missing' };
  const runs = new Set();
  const records = [];
  for (const row of rows) {
    const [runId, headSha, missed, proposed] = Array.isArray(row) ? row : [];
    if (!Number.isSafeInteger(runId) || runId <= 0 || !SHA.test(headSha) || runs.has(runId))
      return { ready: false, reason: 'invalid-comparison' };
    if (!Number.isSafeInteger(missed) || missed < 0 || (needsProposal && !(proposed > 0)))
      return { ready: false, reason: 'invalid-comparison' };
    runs.add(runId);
    records.push({
      comparisonStatus: 'completed',
      qualifying: true,
      headSha,
      falseNegatives: Array(missed).fill(headSha),
    });
  }
  const result = evaluatePilotReadiness(records);
  return {
    ready: result.readyForSelection,
    reason: `${result.reason} ${result.completedRuns}/${result.requiredCompletedRuns}`,
  };
}

function collectionProblem({ main, pullRequest } = {}) {
  for (const seconds of [main, pullRequest])
    if (
      !Array.isArray(seconds) ||
      seconds.length < MIN_COLLECTION_RUNS ||
      !seconds.every((value) => Number.isFinite(value) && value > 0)
    )
      return 'collection-cost-missing';
  return median(main) / median(pullRequest) > MAX_COLLECTION_RATIO
    ? 'collection-cost-above-2x'
    : null;
}

/** Decide what a recorded qualification permits. Anything missing or doubtful permits nothing. */
export function evaluateQualification(text, digests) {
  const refuse = (reason) => ({ selection: false, reuse: false, reason });
  if (text === null) return refuse('qualification-missing');
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return refuse('qualification-unreadable');
  }
  if (record?.schemaVersion !== SCHEMA_VERSION) return refuse('qualification-unreadable');
  if (!ISSUE_LINK.test(record.report)) return refuse('qualification-report-missing');
  if (record.selection?.source !== digests.selection)
    return refuse('selector-changed-since-report');
  const collection = collectionProblem(record.collectionSeconds);
  if (collection) return refuse(collection);
  const corrections = record.corrections ?? [];
  if (
    !Array.isArray(corrections) ||
    !corrections.every(
      (entry) => SHA.test(entry?.sha) && entry.test && ISSUE_LINK.test(entry.evidence),
    )
  )
    return refuse('invalid-correction');
  const selection = readiness(record.selection.comparisons);
  if (!selection.ready) return refuse(selection.reason);
  // Reuse skips tests that selection wants to run, so selection comparisons cannot qualify it.
  const reuse =
    record.reuse?.source === digests.reuse
      ? readiness(record.reuse.comparisons, { needsProposal: true })
      : { ready: false, reason: 'reuse-not-measured' };
  return {
    selection: true,
    reuse: reuse.ready,
    reason: selection.reason,
    reuseReason: reuse.reason,
    corrections,
    digest: createHash('sha256').update(text).digest('hex'),
  };
}

/** Read the tracked qualification for the checked-out selector. */
export function readQualification(root) {
  let text = null;
  try {
    text = readFileSync(`${root}/${QUALIFICATION_PATH}`, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') return { selection: false, reuse: false, reason: error.code };
  }
  const read = (path) => readFileSync(`${root}/${path}`, 'utf8');
  return evaluateQualification(text, {
    selection: sourceDigest(SELECTION_SOURCES, read),
    reuse: sourceDigest(REUSE_SOURCES, read),
  });
}
