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

function occurrenceSpan(row: unknown): DeletedRecordSpan {
  const value = row as { effectiveAt?: unknown; endedAt?: unknown } | null;
  if (!value || typeof value.effectiveAt !== 'string') return null;
  return {
    from: value.effectiveAt,
    to: typeof value.endedAt === 'string' ? value.endedAt : value.effectiveAt,
  };
}

/** Invalidate retained reads once per committed transaction that removed local
 * records. Each removed row's occurrence time is captured inside the same
 * transaction so displayed period citations can ignore unrelated deletions. */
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
            // Unknown time (no reader or read failure) stays conservative.
            const span = await Promise.resolve(writer.get?.(kind, id))
              .then(occurrenceSpan)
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
