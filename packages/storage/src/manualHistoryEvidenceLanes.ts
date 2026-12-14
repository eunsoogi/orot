import { ManualHistoryQuerySchema, toManualHistoryEvidence } from '@orot/domain';
import type {
  ManualHistoryEvidence,
  ManualHistoryQuery,
  ParsedManualHistoryQuery,
} from '@orot/domain';
import { decodeManualHistoryRow } from './manualHistoryPersistence';
import type { SqlExecutor, SqlValue } from './sql';

export const manualHistoryEvidenceLaneLimits = {
  candidates: 40,
  matches: 13,
  terms: 3,
  termLength: 64,
} as const;

type DateRange = Pick<
  ManualHistoryQuery,
  'dateStatus' | 'effectiveDateFrom' | 'effectiveDateThrough'
>;

export type ManualHistoryEvidenceLaneReader = (
  range: DateRange,
  terms: readonly string[],
) => Promise<{ recent: ManualHistoryEvidence[]; matching: ManualHistoryEvidence[][] }>;

const manualHistoryListOrder = 'date_known DESC, effective_date DESC, recorded_at DESC, id ASC';
const manualHistoryColumns =
  'entry.id, entry.entry_kind, entry.effective_date, entry.date_known, ' +
  'entry.recorded_at, entry.ingested_at, entry.supersedes_id, entry.payload_json';

/** Builds an individual history lane for both the list and bounded evidence reads. */
export function manualHistoryListSql(
  query: ParsedManualHistoryQuery,
  excludedIdPrefix?: string,
): { sql: string; parameters: SqlValue[] } {
  return manualHistoryLaneSql(query, excludedIdPrefix, false);
}

function manualHistoryLaneSql(
  query: ParsedManualHistoryQuery,
  excludedIdPrefix: string | undefined,
  identitiesOnly: boolean,
): { sql: string; parameters: SqlValue[] } {
  const conditions = ['1 = 1'];
  const parameters: SqlValue[] = [];
  if (excludedIdPrefix !== undefined) {
    conditions.push('substr(entry.id, 1, ?) <> ?');
    parameters.push(excludedIdPrefix.length, excludedIdPrefix);
  }
  if (!query.includeSuperseded) {
    conditions.push(
      'NOT EXISTS (SELECT 1 FROM manual_history_entries AS successor ' +
        'WHERE successor.supersedes_id = entry.id)',
    );
  }
  if (query.kind) {
    conditions.push('entry.entry_kind = ?');
    parameters.push(query.kind);
  }
  if (query.dateStatus) {
    conditions.push('entry.date_known = ?');
    parameters.push(query.dateStatus === 'known' ? 1 : 0);
  }
  if (query.effectiveDateFrom) {
    conditions.push('entry.effective_date >= ?');
    parameters.push(query.effectiveDateFrom);
  }
  if (query.effectiveDateThrough) {
    conditions.push('entry.effective_date <= ?');
    parameters.push(query.effectiveDateThrough);
  }
  if (query.search) {
    const escapedSearch = query.search.toLowerCase().replace(/[!%_]/g, '!$&');
    const search = '%' + escapedSearch + '%';
    conditions.push(
      "(lower(json_extract(entry.payload_json, '$.title')) LIKE ? ESCAPE '!' OR " +
        "lower(json_extract(entry.payload_json, '$.details')) LIKE ? ESCAPE '!')",
    );
    parameters.push(search, search);
  }
  if (query.limit !== undefined) parameters.push(query.limit);
  return {
    sql:
      'SELECT ' +
      (identitiesOnly ? 'entry.id' : manualHistoryColumns) +
      ' FROM manual_history_entries AS entry WHERE ' +
      conditions.join(' AND ') +
      ' ORDER BY ' +
      manualHistoryListOrder +
      (query.limit === undefined ? '' : ' LIMIT ?'),
    parameters,
  };
}

/** Group the same bounded reads on the caller's committed SQLite owner. Each
 * lane keeps its own order and cap; duplicate IDs still contribute to coverage. */
export async function readManualHistoryEvidenceLanes(
  database: SqlExecutor,
  excludedIdPrefix: string,
  range: DateRange,
  terms: readonly string[],
): ReturnType<ManualHistoryEvidenceLaneReader> {
  const limits = manualHistoryEvidenceLaneLimits;
  if (
    terms.length > limits.terms ||
    terms.some((term) => typeof term !== 'string' || term.length > limits.termLength)
  ) {
    throw new RangeError('Manual history search lanes exceed their bounds.');
  }
  const { dateStatus, effectiveDateFrom, effectiveDateThrough } = range;
  // Do not accept caller-supplied scope overrides, particularly superseded or
  // memory records, even if a structural adapter provides extra properties.
  const scope = { dateStatus, effectiveDateFrom, effectiveDateThrough, includeSuperseded: false };
  const queries = [
    { ...scope, limit: limits.candidates + 1 },
    ...terms.map((search) => ({ ...scope, search, limit: limits.matches })),
  ].map((query) =>
    manualHistoryLaneSql(ManualHistoryQuerySchema.parse(query), excludedIdPrefix, terms.length > 0),
  );
  if (queries.length === 1) {
    // No batching win for the recent-only lane. Keep the original SELECT and
    // its single ordering step instead of sorting a wrapped lane again.
    const { sql, parameters } = queries[0]!;
    const { rows } = await database.execute(sql, parameters);
    return {
      recent: rows.map((row) => toManualHistoryEvidence(decodeManualHistoryRow(row))),
      matching: [],
    };
  }
  const statements = queries.map(
    ({ sql }, index) => `SELECT ${2 ** index} AS membership, bounded.id FROM (${sql}) bounded`,
  );
  // Bound each independently ranked lane first, then hydrate each selected
  // identity once in this same statement. The membership mask retains
  // duplicates for lane limits/coverage without copying their payloads.
  const { rows } = await database.execute(
    `SELECT * FROM (
      WITH lane_ids AS (${statements.join(' UNION ALL ')}),
      selected AS (SELECT id, sum(membership) AS membership FROM lane_ids GROUP BY id)
      SELECT ${manualHistoryColumns}, selected.membership
      FROM selected JOIN manual_history_entries AS entry USING (id)
      ORDER BY ${manualHistoryListOrder}
    )`,
    queries.flatMap(({ parameters }) => parameters),
  );
  const lanes: ManualHistoryEvidence[][] = queries.map(() => []);
  for (const { membership, ...values } of rows) {
    if (
      typeof membership !== 'number' ||
      !Number.isInteger(membership) ||
      membership < 1 ||
      membership >= 2 ** lanes.length
    ) {
      throw new Error('Invalid manual history evidence lane.');
    }
    const evidence = toManualHistoryEvidence(decodeManualHistoryRow(values));
    // A lane is present when its position in the summed binary mask is odd.
    for (const [index, lane] of lanes.entries())
      if (Math.floor(membership / 2 ** index) % 2 === 1) lane.push(evidence);
  }
  const [recent, ...matching] = lanes;
  return { recent: recent!, matching };
}
