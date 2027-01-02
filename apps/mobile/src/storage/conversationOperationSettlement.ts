import type {
  WorkflowOperationIdentity,
  WorkflowOperationJournal,
  WorkflowOperationSettlement,
} from '@orot/agent-runtime';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import type { createScopedLiveJournalState } from './scopedLiveJournalState';

type Row = Record<string, SqlValue>;

/** Final settlement owns the private journal CAS, with an ephemeral alternative only for
 * the exact original scoped claim. It never restores data erased by the durable source trigger. */
export function createConversationOperationSettlement(input: {
  admitted(
    identity: WorkflowOperationIdentity,
    write: (sql: SqlExecutor) => Promise<void>,
  ): Promise<void>;
  row(
    sql: SqlExecutor,
    identity: WorkflowOperationIdentity,
  ): Promise<Row | undefined>;
  matches(value: Row, identity: WorkflowOperationIdentity): boolean;
  keys(identity: WorkflowOperationIdentity): string[];
  scoped?: Awaited<ReturnType<typeof createScopedLiveJournalState>>;
}) {
  const { admitted, row, matches, keys, scoped } = input;
  return async function settle(
    identity: Parameters<WorkflowOperationJournal['complete']>[0],
    unknownCurrent?: () => boolean,
  ): Promise<WorkflowOperationSettlement> {
    if (typeof identity.result !== 'string') return 'denied';
    const proof = scoped?.reserveSettlement(identity);
    const settlement: { value: WorkflowOperationSettlement } = {
      value: 'denied',
    };
    try {
      await admitted(identity, async sql => {
        const previous = await row(sql, identity);
        if (scoped && !scoped.recoverable) {
          if (unknownCurrent) return;
          if (!proof || !(await proof(sql))) return;
          // The original global source trigger already erased durable intent and result.
          // A live-only operation never writes a replacement row, even after successful proof.
          if (
            !previous ||
            (previous.status === 'invalidated' &&
              previous.input === null &&
              previous.refs === null &&
              previous.result === null &&
              previous.claim === null)
          )
            settlement.value = 'live-only';
          return;
        }
        if (
          !previous ||
          !matches(previous, identity) ||
          previous.status !== 'pending' ||
          previous.claim !== identity.claim
        )
          return;
        if (unknownCurrent && !unknownCurrent()) return;
        const updated = await sql.execute(
          `UPDATE conversation_operation_journal SET status = ?, result = ?
        WHERE request_id = ? AND run_id = ? AND operation_id = ? AND claim = ? AND status = 'pending'`,
          [
            unknownCurrent ? 'closed_unknown' : 'completed',
            unknownCurrent ? null : identity.result,
            ...keys(identity),
            identity.claim,
          ],
        );
        if (unknownCurrent && !unknownCurrent())
          throw new Error(
            'External search permission changed during settlement.',
          );
        if (updated.rowsAffected === 1) settlement.value = 'durable';
      });
      return settlement.value;
    } finally {
      // A failed or cancelled exact completion consumes its ephemeral receipt.
      // The erased claim cannot be reconstructed from the durable journal.
      if (proof && settlement.value !== 'durable') scoped?.retire(identity);
    }
  };
}
