import type { SqlExecutor } from '@orot/storage';

export const encounterApprovalReceiptKey = (threadId: string) =>
  'encounter-approval:' + encodeURIComponent(threadId);

interface Receipt {
  sourceId: string;
  approval: string;
  recordIds: string[];
}

/** Read the exact key used by the atomic approval writer and source cleanup.
 * An invalid receipt is not allowed to represent an empty or unsaved review. */
export async function readEncounterApprovalReceipt(
  sql: SqlExecutor,
  threadId: string,
): Promise<Receipt | undefined> {
  const { rows } = await sql.execute(
    'SELECT value FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
    [encounterApprovalReceiptKey(threadId)],
  );
  if (!rows.length) return;
  try {
    const value: unknown = JSON.parse(String(rows[0]?.value));
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).sort().join(',') !== 'approval,recordIds,sourceId' ||
      !('sourceId' in value) ||
      typeof value.sourceId !== 'string' ||
      !('approval' in value) ||
      typeof value.approval !== 'string' ||
      !('recordIds' in value) ||
      !Array.isArray(value.recordIds) ||
      value.recordIds.some(id => typeof id !== 'string') ||
      new Set(value.recordIds).size !== value.recordIds.length
    )
      throw new Error('Invalid approval receipt shape.');
    return {
      sourceId: value.sourceId,
      approval: value.approval,
      recordIds: value.recordIds,
    };
  } catch {
    // The stored approval can contain excerpts; never surface parser input.
    throw new Error('Encounter approval receipt is unavailable.');
  }
}

/** Whether any attempt of one recording was saved. An attempt is its session key
 * and a hexadecimal nonce, so the key range reads the primary key only. */
export async function hasSavedEncounterReview(
  sql: SqlExecutor,
  sessionKey: string,
): Promise<boolean> {
  const first = encounterApprovalReceiptKey(sessionKey + ':');
  const { rows } = await sql.execute(
    'SELECT 1 FROM healthkit_sync_checkpoints WHERE checkpoint_key >= ? AND checkpoint_key < ? LIMIT 1',
    [first, first + 'g'],
  );
  return rows.length > 0;
}
