import type { RecordWriter, SqlExecutor } from '@orot/storage';
import { recordMarkedDeleted } from './typedDeletionMarkers';

/** The writer of a save, for which a record that is marked as deleted is gone
 * while its row is still there. */
export const withoutMarkedRecords = (
  writer: RecordWriter,
  sql?: SqlExecutor,
): RecordWriter => ({
  ...writer,
  async get(kind, id) {
    const marked = await sql?.execute(
      `SELECT ${recordMarkedDeleted('?1', '?2')} AS marked`,
      [id, kind],
    );
    return marked?.rows[0]?.marked === 1 ? null : writer.get(kind, id);
  },
});
