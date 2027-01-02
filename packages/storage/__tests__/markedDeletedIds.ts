import type { SqlDatabase } from '../src';
import { everyRecordMarkedDeleted } from '../src/deletionMarks';

/** These IDs of `ids`, in order, are marked as deleted and no record has them. */
export async function markedDeletedIds(database: SqlDatabase, ids: readonly string[]) {
  const { rows } = await database.execute(
    `SELECT asked.value AS id FROM json_each(?) AS asked
     WHERE ${everyRecordMarkedDeleted('asked.value')} ORDER BY asked.value`,
    [JSON.stringify(ids)],
  );
  return rows.map(({ id }) => id);
}
