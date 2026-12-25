import { STORAGE_TABLES, type SqlDatabase } from '@orot/storage';
import { at } from './memoriesOverSources';

export const tables: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(STORAGE_TABLES).map(([kind, { table }]) => [kind, table]),
  ),
  manual_history: 'manual_history_entries',
};
/** A synthetic row of any table: every required column holds something. */
export async function saveRow(db: SqlDatabase, table: string, id: string) {
  const { rows } = await db.execute(`PRAGMA table_info(${table})`);
  const payload = JSON.stringify({
    ...{ id, effectiveAt: at, recordedAt: at, ingestedAt: at },
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    ...{ details: at, questionText: at },
    ...{ recordingSourceId: 'recording', sourceRecordId: 'recording' },
    ...{ appointmentId: 'appointment', questionId: 'question', revision: 1 },
  });
  const value = (name: string, type: string) => {
    if (name === 'id') return id;
    if (name === 'payload_json') return payload;
    if (name === 'entry_kind') return 'note';
    if (/INT/i.test(type)) return 0;
    return /(_at|date)$/.test(name) ? at : `synthetic-${name}`;
  };
  const columns = rows.filter(
    row => row.notnull === 1 || row.pk || row.name === 'payload_json',
  );
  await db.execute(
    `INSERT INTO ${table}(${columns.map(row => row.name).join()})
      VALUES (${columns.map(() => '?').join()})`,
    columns.map(row => value(String(row.name), String(row.type))),
  );
}

/** What the memory text can hold of the record. */
const field = (kind: string) =>
  ({ appointment: '$.effectiveAt', visit_question: '$.questionText' })[kind] ??
  '$.details';
/** Every edit of a row is a new revision of it. */
export const write = (
  db: SqlDatabase,
  kind: string,
  id: string,
  value: string,
) =>
  db.execute(
    `UPDATE ${tables[kind]} SET payload_json = json_set(payload_json, ?, ?,
      '$.revision', json_extract(payload_json, '$.revision') + 1) WHERE id = ?`,
    [field(kind), value, id],
  );
