import {
  listUnusableSourceIds,
  STORAGE_TABLES,
  type RecordKind,
  type SqlExecutor,
} from '@orot/storage';
import { usableSourceEvidence } from '../healthEvidence/usableSourceEvidence';

/** The row of a visit record can outlive its deleted source. */
const kept = (kind: RecordKind) =>
  kind === 'visit_question' || kind === 'visit_question_record'
    ? 'AND NOT EXISTS (SELECT 1 FROM source_deletion_tombstones fenced WHERE fenced.source_id = r.id)'
    : usableSourceEvidence(kind);

/** Which of these source IDs AI can no longer use: the source was deleted or
 * replaced, or is kept from AI. An ID is that of a record, of a history entry or
 * of an outside sample. It is the rule for the cited sources of a question. */
export async function listSourcesOutOfUse(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<string[]> {
  if (!ids.length) return [];
  const usable = Object.entries(STORAGE_TABLES).map(
    ([kind, { table }]) =>
      `EXISTS (SELECT 1 FROM ${table} r WHERE r.id = wanted.value ${kept(kind as RecordKind)})`,
  );
  const { rows } = await sql.execute(
    `SELECT wanted.value AS id FROM json_each(?) wanted WHERE NOT (${usable.join(' OR ')})`,
    [JSON.stringify(ids)],
  );
  return listUnusableSourceIds(
    sql,
    rows.map(row => String(row.id)),
    usableSourceEvidence,
  );
}
