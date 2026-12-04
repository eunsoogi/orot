import { observeDatabaseOwner } from '../storage/databaseOwnerDiagnostics';
import type {
  RecordRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';
import {
  notifyLocalSourceDeleted,
  type RemovedRecord,
} from '../storage/localDataClearEvents';
import { createRemovedRowCapture, periodRowKinds } from './healthKitRowCapture';

/** Invalidate retained reads once per committed transaction that removed
 * local records: deleted rows, and rows whose edit changed what a health
 * period counts (the previous version is gone). Their period facts are
 * captured in the same transaction, in one read after the write, so displayed
 * period citations can ignore removals that their aggregate does not count.
 * A writer without SQL access reports deleted IDs only (judged as unknown).
 * Further committed results for the same event belong in `details`. */
export async function commitHealthKitChanges(
  repository: Pick<RecordRepository, 'transaction'>,
  write: (writer: RecordWriter, sql?: SqlExecutor) => Promise<number>,
): Promise<number> {
  const ids = new Map<string, string>();
  const written = new Set<string>();
  const records = new Map<string, RemovedRecord>();
  let captured = false;
  const deleted = await repository.transaction((writer, sql) =>
    observeDatabaseOwner('healthkit', async () => {
      captured = !!sql;
      const capture = sql ? createRemovedRowCapture(sql) : undefined;
      const arm = async (kind: string) => {
        if (periodRowKinds.has(kind)) await capture?.arm();
      };
      const count = await write(
        {
          ...writer,
          async put(kind, record) {
            await arm(kind);
            await writer.put(kind, record);
            written.add(record.id);
          },
          async delete(kind, id) {
            await arm(kind);
            const removed = await writer.delete(kind, id);
            if (removed) ids.set(id, kind);
            return removed;
          },
        },
        sql,
      );
      // Only rows this commit wrote or deleted are its removals; trigger side
      // effects are reported by the triggers' own owners.
      if (capture)
        for (const [id, record] of await capture.collect())
          if (written.has(id) || ids.has(id)) records.set(id, record);
      return count;
    }),
  );
  // A captured commit sees every period row it removes; another kind of row
  // is recorded by kind alone, which no health period counts.
  if (captured)
    for (const [id, kind] of ids)
      if (!records.has(id) && !periodRowKinds.has(kind))
        records.set(id, { kind });
  const removed = new Set([...ids.keys(), ...records.keys()]);
  if (removed.size > 0)
    notifyLocalSourceDeleted('healthkit', removed, { records });
  return deleted;
}
