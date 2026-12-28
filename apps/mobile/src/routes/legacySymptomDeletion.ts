import type { RecordRepository } from '@orot/storage';
import type { LocalE5RagService } from '../rag/localE5RagService';

import {
  legacySymptomPendingTable as pendingTable,
  setupLegacySymptomPending,
  readConfirmedLegacySymptomIds,
} from '../storage/legacySymptomPendingSchema';
import { notifyLocalSourceDeleted } from '../storage/localDataClearEvents';
import { whileDeletingSource } from '../storage/stoppedSourceDeletions';
import { readableRecordOwner } from '../storage/readableRecordList';

const deletedTable = 'legacy_symptom_deleted';

/** A durable intent makes interrupted memory and source cleanup visible after restart. */
export async function pendingSymptomDeletions(
  records: RecordRepository,
): Promise<string[]> {
  return records.transaction(async (_writer, sql) => {
    if (!sql) throw new Error('A deletion transaction is required.');
    await setupLegacySymptomPending(sql);
    const result = await sql.execute(`SELECT id FROM ${pendingTable}`);
    return result.rows.map(row => {
      if (typeof row.id !== 'string')
        throw new Error('A deletion identifier is invalid.');
      return row.id;
    });
  });
}

/** Fences derived evidence and leaves a retryable intent if either stage fails. */
export async function removeLegacySymptom(
  records: RecordRepository,
  rag: Pick<LocalE5RagService, 'deleteSymptom'>,
  id: string,
): Promise<boolean> {
  let removed = false;
  return whileDeletingSource(
    id,
    async () => {
      const exists = await records.transaction(async (writer, sql) => {
        if (!sql) throw new Error('A deletion transaction is required.');
        const symptom = await writer.get('symptom_entry', id);
        if (!symptom) return;
        await setupLegacySymptomPending(sql);
        await sql.execute(
          `INSERT OR IGNORE INTO ${pendingTable} (id) VALUES (?)`,
          [id],
        );
        await sql.execute(
          `INSERT OR IGNORE INTO ${deletedTable} (id) VALUES (?)`,
          [id],
        );
        return { id: symptom.id, effectiveAt: symptom.effectiveAt };
      });
      if (!exists) return false;
      // The quarantine fence is committed now; invalidate visible evidence before fallible cleanup.
      // Do not send an untyped raw ID that could identify an unrelated record family.
      notifyLocalSourceDeleted('local', undefined, {
        legacySymptomFence: exists,
      });
      removed = await finishLegacySymptomDeletion(records, rag, id);
      return removed;
    },
    () => removed,
    'symptom_entry',
  );
}

/** The second step belongs to the same typed symptom and its committed intent.
 * Recheck inside the transaction so a stale scan cannot delete a replacement. */
async function finishLegacySymptomDeletion(
  records: RecordRepository,
  rag: Pick<LocalE5RagService, 'deleteSymptom'>,
  id: string,
  verify: () => void = () => {},
): Promise<boolean> {
  return records.transaction(async (writer, sql) => {
    if (!sql) throw new Error('A deletion transaction is required.');
    verify();
    if (!(await readConfirmedLegacySymptomIds(sql, id)).length) return false;
    const record = await writer.get('symptom_entry', id);
    if (!record) throw new Error('The legacy source is no longer available.');
    verify();
    await rag.deleteSymptom(record, sql);
    verify();
    const deleted = await writer.delete('symptom_entry', id);
    if (!deleted) throw new Error('The legacy source is no longer available.');
    await sql.execute(`DELETE FROM ${pendingTable} WHERE id = ?`, [id]);
    verify();
    return true;
  });
}

/** The startup owner resumes only the committed second step, on the same
 * database as the selected record repository. It does not publish a new fence. */
export async function finishStoppedLegacySymptom(
  id: string,
  records: RecordRepository,
  verify: () => void,
): Promise<boolean> {
  const database = readableRecordOwner(records);
  if (!database) return false;
  verify();
  const { createLocalE5RagService } =
    require('../rag/localE5RagService') as typeof import('../rag/localE5RagService');
  verify();
  const rag = createLocalE5RagService(database);
  await rag.prepare();
  verify();
  return finishLegacySymptomDeletion(records, rag, id, verify);
}
