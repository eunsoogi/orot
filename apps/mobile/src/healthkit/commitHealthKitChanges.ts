import { observeDatabaseOwner } from '../storage/databaseOwnerDiagnostics';
import type {
  RecordRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';
import {
  notifyLocalSourceDeleted,
  type DeletedRecordSpan,
} from '../storage/localDataClearEvents';

function snapshot(
  kind: string,
  record: unknown,
): DeletedRecordSpan | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const at = (record as { effectiveAt?: unknown }).effectiveAt;
  return { kind, record, ...(typeof at === 'string' ? { from: at } : {}) };
}

/** Invalidate retained reads once per committed transaction that removed local
 * records. Each removed row is captured inside the same
 * transaction so displayed period citations can ignore deletions that their period
 * aggregate does not include. */
export async function commitHealthKitChanges(
  repository: Pick<RecordRepository, 'transaction'>,
  write: (writer: RecordWriter, sql?: SqlExecutor) => Promise<number>,
): Promise<number> {
  const ids = new Set<string>();
  const spans = new Map<string, DeletedRecordSpan>();
  const deleted = await repository.transaction((writer, sql) =>
    observeDatabaseOwner('healthkit', () =>
      write(
        {
          ...writer,
          async delete(kind, id) {
            // An uncaptured row (no reader or read failure) stays conservative.
            const span = await Promise.resolve(writer.get?.(kind, id))
              .then(row => snapshot(kind, row))
              .catch(() => undefined);
            const removed = await writer.delete(kind, id);
            if (removed) {
              ids.add(id);
              if (span !== undefined) spans.set(id, span);
            }
            return removed;
          },
        },
        sql,
      ),
    ),
  );
  if (deleted > 0) notifyLocalSourceDeleted('healthkit', ids, spans);
  return deleted;
}
