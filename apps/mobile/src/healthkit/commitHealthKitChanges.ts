import { readRecentCatalogMutationReceipt } from '../storage/recentCatalogMutationReceipt';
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
import { removedDerivedResults } from './removedDerivedResults';
import { areHealthImportsOff } from './healthImportRetirement';
import { captureRecordsHealthKitRemoval } from './recordsObservationCommits';

type Versions = {
  kind: string;
  facts: RemovedRowFacts[];
  deleted: boolean;
};
const same = (a: RemovedRowFacts, b: RemovedRowFacts) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Invalidate retained reads once per committed transaction that removed
 * local records: deleted rows, and rows whose edit changed what a health
 * period counts. Importers read a row before replacing it, so an edit's
 * versions come from rows already in hand. A deleted row the commit did not
 * read is captured by armed delete triggers and collected in one read.
 * Commits that only insert run no capture. A writer without SQL access
 * reports such deletions by ID only (judged as unknown). The same event
 * names the Summary runs and saved reports the commit removed
 * (`details.summaryIds`, `details.artifactIds`). */
export async function commitHealthKitChanges(
  repository: Pick<RecordRepository, 'transaction'>,
  write: (
    writer: RecordWriter,
    sql?: SqlExecutor,
    beforeBatchInsert?: () => Promise<unknown>,
  ) => Promise<number>,
  onDeletionAnnounced?: () => void,
  requireCurrent?: () => void,
  mayRefreshCommitted?: () => boolean,
  observationIdentity?: object,
): Promise<number> {
  const healthKitRemovalOwner = captureRecordsHealthKitRemoval(
    repository,
    mayRefreshCommitted,
    observationIdentity,
  );
  const ids = new Map<string, string>();
  const versions = new Map<string, Versions>();
  let captured = new Map<string, RemovedRowFacts>();
  let sqlAvailable = false;
  let summaryIds: ReadonlySet<string> | undefined;
  let artifactIds: ReadonlySet<string> | undefined;
  let recentCatalogUnchanged = false;
  const deleted = await repository.transaction((writer, sql) =>
    observeDatabaseOwner('healthkit', async () => {
      if (areHealthImportsOff()) throw new Error('Health import is off.');
      sqlAvailable = !!sql;
      const capture = sql ? createDeletedRowCapture(sql) : undefined;
      const derived = removedDerivedResults(sql);
      let recentBefore:
        ReturnType<typeof readRecentCatalogMutationReceipt> | undefined;
      const beforeWrite = async () => {
        recentBefore ??= readRecentCatalogMutationReceipt(sql);
        await recentBefore;
        const available = await derived.beforeWrite();
        requireCurrent?.();
        return available;
      };
      // Track the whole wrapped mutation: it may still be taking its
      // pre-write snapshot when the caller returns.
      let pendingWrites = 0;
      let writing = true;
      const trackWrite = async <T>(operation: () => Promise<T>): Promise<T> => {
        if (!writing) throw new Error('The database transaction ended.');
        pendingWrites++;
        try {
          return await operation();
        } finally {
          pendingWrites--;
        }
      };
      const checkWriting = () => {
        if (!writing) throw new Error('The database transaction ended.');
        requireCurrent?.();
      };
      const count = await (async () => {
        try {
          return await write(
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
              put: (kind, record) =>
                trackWrite(async () => {
                  await beforeWrite();
                  checkWriting();
                  await writer.put(kind, record);
                  const known = versions.get(record.id);
                  if (!known || known.deleted) return;
                  const next = rowFacts(kind, record);
                  if (!same(known.facts[known.facts.length - 1]!, next))
                    known.facts.push(next);
                }),
              ...(requireCurrent && {
                putSyncCheckpoint: checkpoint =>
                  trackWrite(async () => {
                    checkWriting();
                    return writer.putSyncCheckpoint(checkpoint);
                  }),
              }),
              delete: (kind, id) =>
                trackWrite(async () => {
                  const known = versions.get(id);
                  if (!known && periodRowKinds.has(kind)) {
                    await capture?.arm();
                    checkWriting();
                  }
                  await beforeWrite();
                  checkWriting();
                  const removed = await writer.delete(kind, id);
                  if (removed) {
                    ids.set(id, kind);
                    if (known) known.deleted = true;
                  }
                  return removed;
                }),
            },
            sql,
            // Pure inserts cannot edit/delete the old rows captured by the typed
            // writer. They still need the same before/after derived-report fence.
            beforeWrite,
          );
        } finally {
          writing = false;
        }
      })();
      // The guarded transaction drains already-submitted native statements
      // on failure. Do not collect here: that SQL could hide an escaped write.
      if (pendingWrites)
        throw new Error('A database statement escaped its transaction.');
      if (capture) captured = await capture.collect();
      await derived.collect();
      summaryIds = derived.summaryIds();
      artifactIds = derived.artifactIds();
      const before = await recentBefore;
      if (before) {
        const after = await readRecentCatalogMutationReceipt(sql);
        recentCatalogUnchanged =
          after?.schema === before.schema && after.revision === before.revision;
      }
      // An owner can retire after a data write while the transaction awaits
      // its protected completion receipts. Throw here so it still rolls back.
      requireCurrent?.();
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
  // A commit that only adds or edits rows can still remove saved reports
  // and Summary runs through period triggers; announce those too.
  if (removed.size > 0 || artifactIds?.size || summaryIds?.size) {
    notifyLocalSourceDeleted('healthkit', removed, {
      records,
      ...(healthKitRemovalOwner && { healthKitRemovalOwner }),
      summaryIds,
      artifactIds,
      ...(recentCatalogUnchanged ? { recentCatalogUnchanged: true } : {}),
    });
    // It covers any earlier upserts from this import and the current commit.
    onDeletionAnnounced?.();
  }
  return deleted;
}
