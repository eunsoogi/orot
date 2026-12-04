import { observeDatabaseOwner } from '../storage/databaseOwnerDiagnostics';
import type {
  RecordRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';
import {
  notifyLocalSourceDeleted,
  type RemovedRecord,
  type RemovedRowFacts,
} from '../storage/localDataClearEvents';
import {
  createDeletedRowCapture,
  periodRowKinds,
  rowFacts,
} from './healthKitRowCapture';

type Versions = { kind: string; facts: RemovedRowFacts[]; deleted: boolean };
const same = (a: RemovedRowFacts, b: RemovedRowFacts) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Invalidate retained reads once per committed transaction that removed
 * local records: deleted rows, and rows whose edit changed what a health
 * period counts. Importers read a row before replacing it, so an edit's
 * versions come from rows already in hand. A deleted row the commit did not
 * read is captured by armed delete triggers and collected in one read.
 * Commits that only insert run no capture. A writer without SQL access
 * reports such deletions by ID only (judged as unknown). The event's
 * `details` object can carry further committed results of the same commit. */
export async function commitHealthKitChanges(
  repository: Pick<RecordRepository, 'transaction'>,
  write: (writer: RecordWriter, sql?: SqlExecutor) => Promise<number>,
): Promise<number> {
  const ids = new Map<string, string>();
  const versions = new Map<string, Versions>();
  let captured = new Map<string, RemovedRowFacts>();
  let sqlAvailable = false;
  const deleted = await repository.transaction((writer, sql) =>
    observeDatabaseOwner('healthkit', async () => {
      sqlAvailable = !!sql;
      const capture = sql ? createDeletedRowCapture(sql) : undefined;
      const count = await write(
        {
          ...writer,
          async get(kind, id) {
            const row = await writer.get(kind, id);
            if (row && periodRowKinds.has(kind) && !versions.has(id))
              versions.set(id, {
                kind,
                facts: [rowFacts(kind, row)],
                deleted: false,
              });
            return row;
          },
          async put(kind, record) {
            await writer.put(kind, record);
            const known = versions.get(record.id);
            if (!known || known.deleted) return;
            const next = rowFacts(kind, record);
            if (!same(known.facts[known.facts.length - 1]!, next))
              known.facts.push(next);
          },
          async delete(kind, id) {
            const known = versions.get(id);
            if (!known && periodRowKinds.has(kind)) await capture?.arm();
            const removed = await writer.delete(kind, id);
            if (removed) {
              ids.set(id, kind);
              if (known) known.deleted = true;
            }
            return removed;
          },
        },
        sql,
      );
      if (capture) captured = await capture.collect();
      return count;
    }),
  );
  const records = new Map<string, RemovedRecord>();
  for (const [id, { facts, deleted: gone }] of versions)
    if (facts.length > 1 || gone)
      records.set(id, {
        ...facts[0]!,
        ...(facts.length > 1 ? { later: facts.slice(1), deleted: gone } : {}),
      });
  for (const [id, kind] of ids)
    if (!records.has(id)) {
      const facts = captured.get(id);
      if (facts) records.set(id, facts);
      // No health period counts another kind of row.
      else if (sqlAvailable && !periodRowKinds.has(kind))
        records.set(id, { kind });
    }
  const removed = new Set([...ids.keys(), ...records.keys()]);
  if (removed.size > 0)
    notifyLocalSourceDeleted('healthkit', removed, { records });
  return deleted;
}
