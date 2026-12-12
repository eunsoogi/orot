import type { SqlExecutor } from '@orot/storage';
import {
  summaryCatalogRevisions,
  summaryCatalogRevisionTableSql,
  summaryCatalogRevisionTriggers,
} from '../storage/summaryCatalogRevisions';
import type { RecentMaterialRow } from './catalog';
import { recentSummaryStamp } from './catalogRowOwner';
import type { GeneratedReportRow } from './types';

type LegacyRevision = Readonly<{
  schema: number;
  daily: readonly [identity: string, revision: number] | null;
}>;

const legacyRevisions = new WeakMap<object, LegacyRevision>();

export const recentLegacySummaryRevision = (row: object) =>
  legacyRevisions.get(row);

function isLegacyCandidate(row: RecentMaterialRow): row is GeneratedReportRow {
  return (
    row.origin === 'summary' && !row.unavailable && !recentSummaryStamp(row)
  );
}

/** The untouched legacy row has *no* ledger entry. That is meaningful only
 * for the lifetime of the verified canonical table and all mutation triggers. */
async function readCanonicalClock(tx: SqlExecutor) {
  const expected = new Map([
    [summaryCatalogRevisions, summaryCatalogRevisionTableSql],
    ...summaryCatalogRevisionTriggers.map(
      ({ name, sql }) => [name, sql] as const,
    ),
  ]);
  const { rows } = await tx.execute(
    `SELECT schema_version, name, sql FROM pragma_schema_version
     CROSS JOIN main.sqlite_master WHERE name IN (?,?,?,?)`,
    [...expected.keys()],
  );
  const schema = rows[0]?.schema_version;
  if (
    rows.length !== expected.size ||
    typeof schema !== 'number' ||
    !Number.isSafeInteger(schema) ||
    schema <= 0 ||
    !rows.every(
      row =>
        row.schema_version === schema &&
        typeof row.name === 'string' &&
        expected.get(row.name) === row.sql,
    )
  )
    return;
  return schema;
}

/** Body-free same-snapshot proof. For Daily also require the exact currently
 * active typed pointer; ordinary legacy summaries cannot adopt a Daily row. */
async function readLegacyRevisions(
  tx: SqlExecutor,
  rows: readonly GeneratedReportRow[],
) {
  const results = new Map<string, LegacyRevision>();
  if (!rows.length || rows.length > 21) return results;
  const schema = await readCanonicalClock(tx);
  if (schema === undefined) return results;
  const { rows: available } = await tx.execute(
    `SELECT r.id, d.identity_key, d.revision
       FROM json_each(?) wanted JOIN main.symptom_summary_runs r
         ON r.id=json_extract(wanted.value,'$.id')
         AND r.created_at=json_extract(wanted.value,'$.createdAt')
       LEFT JOIN main.daily_report_revisions d ON d.run_id=r.id
       WHERE NOT EXISTS (SELECT 1 FROM main.${summaryCatalogRevisions} v WHERE v.summary_id=r.id)
         AND (
           (json_extract(wanted.value,'$.kind') <> 'daily_report' AND d.run_id IS NULL)
           OR (json_extract(wanted.value,'$.kind') = 'daily_report' AND EXISTS (
             SELECT 1 FROM main.daily_report_heads h WHERE h.active_run_id=r.id
               AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision
           ))
         )`,
    [
      JSON.stringify(
        rows.map(({ id, createdAt, kind }) => ({ id, createdAt, kind })),
      ),
    ],
  );
  for (const { id, identity_key: key, revision } of available) {
    if (typeof id !== 'string' || results.has(id)) return new Map();
    if (key === null && revision === null) {
      results.set(id, { schema, daily: null });
    } else if (
      typeof key === 'string' &&
      key.length > 0 &&
      typeof revision === 'number' &&
      Number.isSafeInteger(revision) &&
      revision > 0
    ) {
      results.set(id, { schema, daily: [key, revision] });
    }
  }
  return results;
}

export async function stampRecentLegacySummaryRows(
  tx: SqlExecutor,
  rows: readonly RecentMaterialRow[],
) {
  const candidates = rows.filter(isLegacyCandidate);
  if (!candidates.length) return;
  try {
    const stamps = await readLegacyRevisions(tx, candidates);
    for (const row of candidates) {
      const stamp = stamps.get(row.id);
      if (stamp) legacyRevisions.set(row, stamp);
    }
  } catch {
    // Missing or unconfirmed durable provenance cannot create a tap permit.
  }
}

export async function verifyRecentLegacySummaryRevision(
  tx: SqlExecutor,
  row: GeneratedReportRow,
  expected: LegacyRevision,
) {
  if (!isLegacyCandidate(row)) return false;
  const current = (await readLegacyRevisions(tx, [row])).get(row.id);
  return (
    current?.schema === expected.schema &&
    (expected.daily === null
      ? current.daily === null
      : current.daily?.[0] === expected.daily[0] &&
        current.daily[1] === expected.daily[1])
  );
}
