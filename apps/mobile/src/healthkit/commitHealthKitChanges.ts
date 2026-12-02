import { observeDatabaseOwner } from '../storage/databaseOwnerDiagnostics';
import type {
  RecordRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';
import { notifyLocalSourceDeleted } from '../storage/localDataClearEvents';

/** Invalidate retained reads once per committed transaction that removed local records. */
export async function commitHealthKitChanges(
  repository: Pick<RecordRepository, 'transaction'>,
  write: (writer: RecordWriter, sql?: SqlExecutor) => Promise<number>,
): Promise<number> {
  const ids = new Set<string>();
  const deleted = await repository.transaction((writer, sql) =>
    observeDatabaseOwner('healthkit', () =>
      write(
        {
          ...writer,
          async delete(kind, id) {
            const removed = await writer.delete(kind, id);
            if (removed) ids.add(id);
            return removed;
          },
        },
        sql,
      ),
    ),
  );
  if (deleted > 0) notifyLocalSourceDeleted('healthkit', ids);
  return deleted;
}
