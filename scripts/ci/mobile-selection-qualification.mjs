import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSelectorVersion } from './mobile-selector-version.mjs';
import { evaluatePilotReadiness } from './mobile-shadow-compare.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const QUALIFICATION_PATH = 'scripts/ci/mobile-selection-qualification.json';
const SCHEMA_VERSION = 1;
const MAX_COLLECTION_RATIO = 2;
const MIN_COLLECTION_RUNS = 5;
const SHA = /^[a-f0-9]{40}$/;
const ISSUE_LINK = /^https:\/\/github\.com\/eunsoogi\/orot\/issues\/\d+#issuecomment-\d+$/;

/**
 * Every file that decides which passes are proposed for reuse or how that is judged. The selector
 * has its own version; changing any of these files restarts only the count of reuse comparisons.
 */
export const REUSE_SOURCES = Object.freeze([
  'scripts/ci/mobile-direct-reader-discovery.mjs',
  'scripts/ci/mobile-selection-evidence.mjs',
  'scripts/ci/mobile-selection-inputs.mjs',
  'scripts/ci/mobile-selection-plan.mjs',
  'scripts/ci/mobile-shadow-compare.mjs',
  'scripts/ci/run-mobile-selection.mjs',
  'scripts/ci/runtime-test-import-syntax.mjs',
  'scripts/ci/runtime-test-imports.mjs',
  'scripts/ci/runtime-test-paths.mjs',
  'scripts/ci/runtime-test-tokenizer.mjs',
  'scripts/ci/runtime-test-workspace.mjs',
]);

/** Name the checked-out selector and reuse code, so that comparisons of other versions never count. */
export function currentVersions(root = ROOT) {
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const reuse = createHash('sha256');
  for (const path of REUSE_SOURCES) reuse.update(`${path}\0${read(path)}\0`);
  return { selection: resolveSelectorVersion(read), reuse: reuse.digest('hex') };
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
function readiness({ source, comparisons: rows }, version, { needsProposal = false } = {}) {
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
      selectorVersion: source,
      headSha,
      falseNegatives: Array(missed).fill(headSha),
    });
  }
  const result = evaluatePilotReadiness(records, { selectorVersion: version });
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
export function evaluateQualification(text, versions) {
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
  if (record.selection?.source !== versions.selection)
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
  const selection = readiness(record.selection, versions.selection);
  if (!selection.ready) return refuse(selection.reason);
  // Reuse skips tests that selection wants to run, so selection comparisons cannot qualify it.
  const reuse =
    record.reuse?.source === versions.reuse
      ? readiness(record.reuse, versions.reuse, { needsProposal: true })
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
  return evaluateQualification(text, currentVersions(root));
}
