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
