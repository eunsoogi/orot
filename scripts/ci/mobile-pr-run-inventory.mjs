/**
 * Read the whole reviewed PR workflow interval. GitHub limits filtered workflow-run
 * searches to 1,000 results, so split that interval rather than silently truncating
 * history. The page size is an API property, not a qualification limit.
 */
const PAGE_SIZE = 100;
const FILTERED_RUN_LIMIT = 1000;
const SHA = /^[0-9a-f]{40}$/;
const SELECTOR = /^[0-9a-f]{64}$/;
const REPORT = /^https:\/\/github\.com\/eunsoogi\/orot\/issues\/\d+#issuecomment-\d+$/;
const SECOND = 1000;

const timestamp = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;

export function validPrEvidenceAnchor(anchor) {
  return Boolean(
    anchor &&
    REPORT.test(anchor.report) &&
    SELECTOR.test(anchor.selectorVersion) &&
    Number.isFinite(timestamp(anchor.startedAt)) &&
    timestamp(anchor.startedAt) <= timestamp(anchor.reviewedThrough),
  );
}

const sameAnchor = (left, right) =>
  ['report', 'selectorVersion', 'startedAt', 'reviewedThrough'].every(
    (key) => left[key] === right[key],
  );

export function compatiblePrEvidenceAnchor(origin, latest) {
  return (
    validPrEvidenceAnchor(origin) &&
    validPrEvidenceAnchor(latest) &&
    (sameAnchor(origin, latest) ||
      (timestamp(latest.startedAt) >= timestamp(origin.startedAt) &&
        timestamp(latest.reviewedThrough) >= timestamp(origin.reviewedThrough)))
  );
}

function validCheckpoint(checkpoint) {
  return (
    checkpoint?.schemaVersion === 1 &&
    validPrEvidenceAnchor(checkpoint.anchor) &&
    Array.isArray(checkpoint.observed) &&
    checkpoint.observed.every(
      (row) =>
        row &&
        Number.isSafeInteger(row.runId) &&
        row.runId > 0 &&
        SHA.test(row.headSha) &&
        Number.isSafeInteger(row.throughAttempt) &&
        row.throughAttempt > 0,
    ) &&
    new Set(checkpoint.observed.map(({ runId }) => runId)).size === checkpoint.observed.length
  );
}

/** Concurrent audits can advance different run prefixes. Their immutable origin and exact head
 * identities must agree; the maximum contiguous verified prefix per run loses no evidence.
 */
export function mergePrMissCheckpoints(checkpoints) {
  if (!Array.isArray(checkpoints) || !checkpoints.length) return null;
  if (!checkpoints.every(validCheckpoint)) return null;
  const { anchor } = checkpoints[0];
  const observed = new Map();
  for (const checkpoint of checkpoints) {
    if (!sameAnchor(checkpoint.anchor, anchor)) return null;
    for (const row of checkpoint.observed) {
      const before = observed.get(row.runId);
      if (before && before.headSha !== row.headSha) return null;
      if (!before || before.throughAttempt < row.throughAttempt) observed.set(row.runId, row);
    }
  }
  return {
    schemaVersion: 1,
    anchor,
    observed: [...observed.values()].sort((left, right) => left.runId - right.runId),
  };
}

export function emptyPrMissCheckpoint(anchor) {
  return { schemaVersion: 1, anchor, observed: [] };
}

/** Read exact pagination, rejecting a missing, duplicated, reordered, or moving page. */
export async function readAllPrEvidencePages(readJson, path, field, first = null) {
  const delimiter = path.includes('?') ? '&' : '?';
  const fetchPage = (page) => readJson(`${path}${delimiter}per_page=${PAGE_SIZE}&page=${page}`);
  const initial = first ?? (await fetchPage(1));
  const total = initial.total_count;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('missing evidence count');
  const entries = [];
  const ids = new Set();
  for (let page = 1; page <= Math.max(1, Math.ceil(total / PAGE_SIZE)); page += 1) {
    const data = page === 1 ? initial : await fetchPage(page);
    const rows = data[field];
    const expected = Math.min(PAGE_SIZE, Math.max(0, total - entries.length));
    if (data.total_count !== total || !Array.isArray(rows) || rows.length !== expected)
      throw new Error('incomplete evidence page');
    for (const row of rows) {
      if (!Number.isSafeInteger(row?.id) || row.id <= 0 || ids.has(row.id))
        throw new Error('ambiguous evidence identity');
      ids.add(row.id);
      entries.push(row);
    }
  }
  return entries;
}

const iso = (seconds) => new Date(seconds * SECOND).toISOString().replace('.000Z', 'Z');

export async function listPrEvidenceRuns(readJson, repository, anchor, now) {
  if (!validPrEvidenceAnchor(anchor)) throw new Error('unreviewed PR evidence origin');
  const start = Math.floor(timestamp(anchor.startedAt) / SECOND);
  const end = Math.floor(now / SECOND);
  if (!Number.isSafeInteger(end) || end < start) throw new Error('invalid evidence snapshot time');
  const endpoint = `repos/${repository}/actions/workflows/unit-test.yml/runs`;
  const walk = async (from, to) => {
    const created = encodeURIComponent(`${iso(from)}..${iso(to)}`);
    const path = `${endpoint}?event=pull_request&created=${created}`;
    const first = await readJson(`${path}&per_page=${PAGE_SIZE}&page=1`);
    if (!Number.isSafeInteger(first.total_count) || first.total_count < 0)
      throw new Error('incomplete PR evidence list');
    if (first.total_count >= FILTERED_RUN_LIMIT) {
      if (from === to) throw new Error('unprovable PR evidence interval');
      const middle = Math.floor((from + to) / 2);
      const older = await walk(from, middle);
      const newer = await walk(middle + 1, to);
      return [...newer, ...older];
    }
    const rows = await readAllPrEvidencePages(readJson, path, 'workflow_runs', first);
    if (
      rows.some(
        (row, index) =>
          !Number.isFinite(timestamp(row.created_at)) ||
          timestamp(row.created_at) < from * SECOND ||
          timestamp(row.created_at) >= (to + 1) * SECOND ||
          (index > 0 && timestamp(rows[index - 1].created_at) < timestamp(row.created_at)),
      )
    )
      throw new Error('reordered or foreign PR evidence interval');
    // GitHub orders runs by 1-second created_at DESC, so same-second IDs can invert;
    // sort deterministically after validating bounds, timestamps, and unique IDs.
    return rows.sort(
      (left, right) =>
        timestamp(right.created_at) - timestamp(left.created_at) || right.id - left.id,
    );
  };
  const rows = await walk(start, end);
  if (new Set(rows.map(({ id }) => id)).size !== rows.length)
    throw new Error('overlapping PR evidence intervals');
  return rows;
}
