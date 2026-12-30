import type { EvidenceReference } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

/** The original storage binding owns each steering instruction. Sizing may
 * reframe history without changing any appended instruction, only before a
 * journal identity or dispatch claim exists. A completed operation never moves. */
export function reframeConversationSteering(input: {
  database: SqlDatabase;
  keys: readonly string[];
  live(sql: SqlExecutor, epoch: number): Promise<boolean>;
  valid(evidence: readonly EvidenceReference[]): Promise<boolean>;
}) {
  const { database, keys } = input;
  const epoch = async (sql: SqlExecutor) =>
    (
      await sql.execute(
        'SELECT value FROM conversation_journal_epoch WHERE id = 1',
      )
    ).rows[0]?.value;
  return async (
    operationId: string,
    beforeBase: LanguageModelRequest,
    beforePayload: LanguageModelRequest,
    afterBase: LanguageModelRequest,
    afterPayload: LanguageModelRequest,
    evidence: readonly EvidenceReference[],
  ) => {
    if (!operationId || operationId.length > 300) return false;
    const suffix = beforePayload.messages.slice(beforeBase.messages.length);
    if (
      suffix.some(message => message.role !== 'user') ||
      stableJson({
        ...beforeBase,
        messages: [...beforeBase.messages, ...suffix],
      }) !== stableJson(beforePayload) ||
      stableJson({
        ...afterBase,
        messages: [...afterBase.messages, ...suffix],
      }) !== stableJson(afterPayload)
    )
      return false;
    const originalEpoch = await epoch(database);
    if (typeof originalEpoch !== 'number' || !(await input.valid(evidence)))
      return false;
    let accepted = false;
    await database.transaction(async tx => {
      if (
        (await epoch(tx)) !== originalEpoch ||
        !(await input.live(tx, originalEpoch))
      )
        return;
      const journal = await tx.execute(
        'SELECT operation_id FROM conversation_operation_journal WHERE request_id=? AND run_id=? AND operation_id=?',
        [...keys, operationId],
      );
      if (journal.rows.length) return;
      const before = await tx.execute(
        'SELECT base,payload FROM conversation_steering_bindings WHERE request_id=? AND run_id=? AND operation_id=?',
        [...keys, operationId],
      );
      const row = before.rows[0];
      if (!row) {
        accepted = suffix.length === 0;
        return;
      }
      if (
        row.base !== stableJson(beforeBase) ||
        row.payload !== stableJson(beforePayload)
      )
        return;
      const updated = await tx.execute(
        'UPDATE conversation_steering_bindings SET base=?,payload=? WHERE request_id=? AND run_id=? AND operation_id=? AND base=? AND payload=?',
        [
          stableJson(afterBase),
          stableJson(afterPayload),
          ...keys,
          operationId,
          row.base,
          row.payload,
        ],
      );
      accepted = updated.rowsAffected === 1;
    });
    return accepted;
  };
}
