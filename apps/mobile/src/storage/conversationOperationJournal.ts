import { validAuxiliaryReviewIdentity } from './conversationReviewIdentity';
import { createConversationSteeringStorage } from './conversationSteeringStorage';
import type {
  WorkflowOperationJournal,
  WorkflowOperationIdentity,
  WorkflowOperationRecord,
} from '@orot/agent-runtime';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationContinuationIdentity } from './conversationWorkflowContinuationIdentity';
import { preparedConversationOperation } from './conversationPreparedOperation';
import { setupConversationOperationJournal } from './conversationOperationJournalSchema';
import { activeConversationOperationOwner } from './activeConversationOperationOwner';

/** One live request/run owner; grants are deliberately not cached. A pending
 * intent never replays. `current` is false once the original invocation ended
 * or changed. Records that change meanwhile do not matter: the answer is built
 * from what was read when it started. */
export async function createConversationOperationJournal(
  database: SqlDatabase,
  owner: ConversationContinuationIdentity & { operationRunId: string },
  current: () => boolean,
): Promise<WorkflowOperationJournal> {
  await setupConversationOperationJournal(database);
  const keys = (identity: WorkflowOperationIdentity) => [
    owner.requestId,
    owner.operationRunId,
    identity.operationId,
  ];
  const live = async (sql: SqlExecutor) =>
    current() && (await activeConversationOperationOwner(sql, owner));
  const valid = (identity: WorkflowOperationIdentity) =>
    validAuxiliaryReviewIdentity(identity) &&
    !!identity.operationId &&
    identity.operationId.length <= 300 &&
    typeof identity.input === 'string' &&
    Array.isArray(identity.evidenceReferences);
  async function admitted(
    identity: WorkflowOperationIdentity,
    write: (sql: SqlExecutor) => Promise<void>,
  ) {
    if (!valid(identity)) return;
    await database.transaction(async sql => {
      if (await live(sql)) await write(sql);
    });
  }
  async function row(sql: SqlExecutor, identity: WorkflowOperationIdentity) {
    return (
      await sql.execute(
        `SELECT * FROM conversation_operation_journal
      WHERE request_id = ? AND run_id = ? AND operation_id = ?`,
        keys(identity),
      )
    ).rows[0];
  }
  const matches = (
    value: NonNullable<Awaited<ReturnType<typeof row>>>,
    identity: WorkflowOperationIdentity,
  ) =>
    (value.purpose ?? undefined) === identity.purpose &&
    value.input === identity.input &&
    value.refs === stableJson(identity.evidenceReferences);
  async function complete(
    identity: Parameters<WorkflowOperationJournal['complete']>[0],
    unknownCurrent?: () => boolean,
  ) {
    if (typeof identity.result !== 'string') return false;
    let completed = false;
    await admitted(identity, async sql => {
      const previous = await row(sql, identity);
      if (
        !previous ||
        !matches(previous, identity) ||
        previous.status !== 'pending' ||
        previous.claim !== identity.claim ||
        (unknownCurrent && !unknownCurrent())
      )
        return;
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
      // An unknown dispatch cannot close under a revoked permission.
      if (unknownCurrent && !unknownCurrent())
        throw new Error(
          'External search permission changed during settlement.',
        );
      completed = updated.rowsAffected === 1;
    });
    return completed;
  }
  const steering = await createConversationSteeringStorage({
    database,
    requestId: owner.requestId,
    runId: owner.operationRunId,
    live,
  });
  const prepared = { database, live, row };
  return {
    steering,
    loadPrepared: preparedConversationOperation(prepared),
    loadRecordedInput: preparedConversationOperation({
      ...prepared,
      includeCompleted: true,
    }),
    async loadOrCreate(identity) {
      let result: WorkflowOperationRecord = { status: 'invalidated' };
      await admitted(identity, async sql => {
        const previous = await row(sql, identity);
        if (!previous) {
          await sql.execute(
            `INSERT INTO conversation_operation_journal
            (request_id, run_id, operation_id, input, refs, purpose, status, revision)
            VALUES (?, ?, ?, ?, ?, ?, 'ready', 0)`,
            [
              ...keys(identity),
              identity.input,
              stableJson(identity.evidenceReferences),
              identity.purpose ?? null,
            ],
          );
          result = { status: 'ready', revision: 0 };
        } else if (!matches(previous, identity)) {
          await sql.execute(
            "UPDATE conversation_operation_journal SET status = 'invalidated', input = NULL, refs = NULL, result = NULL, claim = NULL WHERE request_id = ? AND run_id = ? AND operation_id = ?",
            keys(identity),
          );
        } else {
          if (previous.status === 'ready')
            result = { status: 'ready', revision: Number(previous.revision) };
          if (
            previous.status === 'pending' ||
            previous.status === 'closed_unknown'
          )
            result = { status: previous.status };
          if (
            previous.status === 'completed' &&
            typeof previous.result === 'string'
          )
            result = { status: 'completed', result: previous.result };
        }
      });
      return result;
    },
    async begin(identity) {
      let result: Awaited<ReturnType<WorkflowOperationJournal['begin']>> = {
        status: 'blocked',
      };
      await admitted(identity, async sql => {
        const previous = await row(sql, identity);
        if (
          !previous ||
          !matches(previous, identity) ||
          previous.status !== 'ready' ||
          previous.revision !== identity.revision
        )
          return;
        const claim = `${owner.operationRunId}:${identity.operationId}:${identity.revision + 1}`;
        const updated = await sql.execute(
          `UPDATE conversation_operation_journal SET status = 'pending', revision = revision + 1, claim = ?
          WHERE request_id = ? AND run_id = ? AND operation_id = ? AND status = 'ready' AND revision = ?`,
          [claim, ...keys(identity), identity.revision],
        );
        if (updated.rowsAffected === 1) result = { status: 'claimed', claim };
      });
      return result;
    },
    closeUnknownExternal(identity, permissionCurrent) {
      return complete({ ...identity, result: '' }, permissionCurrent);
    },
    complete: identity => complete(identity),
  };
}
