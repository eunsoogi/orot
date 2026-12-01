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

/** Builds an individual history lane for both the list and bounded evidence reads. */
export function manualHistoryListSql(
  query: ParsedManualHistoryQuery,
  excludedIdPrefix?: string,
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
      'SELECT entry.id, entry.entry_kind, entry.effective_date, entry.date_known, ' +
      'entry.recorded_at, entry.ingested_at, entry.supersedes_id, entry.payload_json ' +
      'FROM manual_history_entries AS entry WHERE ' +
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
  ].map((query) => manualHistoryListSql(ManualHistoryQuerySchema.parse(query), excludedIdPrefix));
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
    ({ sql }, index) => `SELECT ${index} AS lane, bounded.* FROM (${sql}) bounded`,
  );
  // The guarded connection admits this as read-only SELECT, as with each
  // original lane. Keep each branch bounded before the outer lane ordering.
  const { rows } = await database.execute(
    statements.join(' UNION ALL ') + ' ORDER BY lane ASC, ' + manualHistoryListOrder,
    queries.flatMap(({ parameters }) => parameters),
  );
  const lanes: ManualHistoryEvidence[][] = queries.map(() => []);
  for (const { lane, ...values } of rows) {
    if (typeof lane !== 'number' || !Number.isInteger(lane) || !lanes[lane]) {
      throw new Error('Invalid manual history evidence lane.');
    }
    lanes[lane].push(toManualHistoryEvidence(decodeManualHistoryRow(values)));
  }
  const [recent, ...matching] = lanes;
  return { recent: recent!, matching };
}
