import { unusableAgentMemoryIds } from './savedMemorySourceState';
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
import type {
  LiveScopedJournalAuthority,
  LiveSteeringMutationWitness,
} from './liveScopedJournalAuthority';
import {
  createScopedLiveJournalState,
  journalEpoch,
} from './scopedLiveJournalState';
import { createConversationOperationSettlement } from './conversationOperationSettlement';
import { activeConversationOperationOwner } from './activeConversationOperationOwner';

/** One live request/run owner; grants are deliberately not cached. A pending intent never replays. */
export async function createConversationOperationJournal(
  database: SqlDatabase,
  owner: ConversationContinuationIdentity & { operationRunId: string },
  validate: (identity: WorkflowOperationIdentity) => Promise<boolean>,
  authority?: LiveScopedJournalAuthority,
  steeringWitness?: LiveSteeringMutationWitness,
): Promise<
  WorkflowOperationJournal & { readonly recoverySourceEpoch?: number }
> {
  await setupConversationOperationJournal(database);
  const scoped =
    authority &&
    (await createScopedLiveJournalState(database, authority, steeringWitness));
  const keys = (identity: WorkflowOperationIdentity) => [
    owner.requestId,
    owner.operationRunId,
    identity.operationId,
  ];
  async function live(sql: SqlExecutor, epoch: number) {
    if ((await journalEpoch(sql)) !== epoch) return false;
    return activeConversationOperationOwner(sql, owner);
  }
  async function valid(identity: WorkflowOperationIdentity) {
    // Lazy source tables may have appeared since this request opened.
    await setupConversationOperationJournal(database);
    if (
      !validAuxiliaryReviewIdentity(identity) ||
      !identity.operationId ||
      identity.operationId.length > 300 ||
      typeof identity.input !== 'string' ||
      !Array.isArray(identity.evidenceReferences)
    )
      return undefined;
    const epoch = await journalEpoch(database);
    if (epoch === undefined) return undefined;
    try {
      return (await validate(identity)) ? epoch : undefined;
    } catch {
      return undefined;
    }
  }
  /** The evidence check runs outside the transaction, because it reads the
   * database itself. When a memory became unusable in between, because the person
   * deleted it or its source was removed, it runs again: such a memory must not
   * enter a new row. */
  async function admitted(
    identity: WorkflowOperationIdentity,
    write: (sql: SqlExecutor) => Promise<void>,
  ) {
    for (let settled = false; !settled;) {
      const unusable = (await unusableAgentMemoryIds(database)).size;
      const epoch = await valid(identity);
      if (epoch === undefined) return;
      await database.transaction(async sql => {
        settled = (await unusableAgentMemoryIds(sql)).size === unusable;
        if (!settled) return;
        if (scoped) {
          // A same-owner scope receipt, not the current global epoch alone, admits a live operation.
          // The callback must check the exact original receipt inside this transaction.
          if (
            (await scoped.inspect(sql)) !== undefined &&
            (await activeConversationOperationOwner(sql, owner))
          )
            await write(sql);
        } else if (await live(sql, epoch)) await write(sql);
      });
    }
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
  const settle = createConversationOperationSettlement({
    admitted,
    row,
    matches,
    keys,
    scoped,
  });
  const steering = await createConversationSteeringStorage({
    database,
    requestId: owner.requestId,
    runId: owner.operationRunId,
    live: async (sql, epoch) =>
      (!scoped ||
        ((await scoped.inspect(sql)) !== undefined && scoped.recoverable)) &&
      (await live(sql, epoch)),
    valid: async evidenceReferences =>
      (await valid({
        operationId: 'steering',
        input: '',
        evidenceReferences,
      })) !== undefined,
  });
  const readPrepared = (includeCompleted?: true) => {
    const read = preparedConversationOperation({
      database,
      live,
      row,
      valid,
      includeCompleted,
    });
    return async (operationId: string) =>
      !scoped || (await scoped.refresh()) ? read(operationId) : undefined;
  };
  return {
    get steering() {
      return scoped && !scoped.recoverable ? undefined : steering;
    },
    refreshRecovery: scoped?.refresh,
    disposeLiveScope: scoped?.dispose,
    recoverySourceEpoch: scoped?.origin,
    settle,
    loadPrepared: readPrepared(),
    loadRecordedInput: readPrepared(true),
    async loadOrCreate(identity) {
      let result: WorkflowOperationRecord = { status: 'invalidated' };
      await admitted(identity, async sql => {
        const previous = await row(sql, identity);
        if (scoped && !scoped.recoverable) {
          if (
            previous &&
            (!scoped.has(identity) || previous.status !== 'invalidated')
          )
            return;
          if (await scoped.ready(identity, sql, 0))
            result = { status: 'ready', revision: 0 };
          return;
        }
        if (!previous) {
          if (scoped && !(await scoped.ready(identity, sql, 0))) return;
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
          if (
            previous.status === 'ready' &&
            (!scoped ||
              (await scoped.ready(identity, sql, Number(previous.revision))))
          )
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
        const claim = `${owner.operationRunId}:${identity.operationId}:${identity.revision + 1}`;
        if (scoped && !scoped.recoverable) {
          if (previous && previous.status !== 'invalidated') return;
          if (await scoped.claim(identity, sql, claim))
            result = { status: 'claimed', claim };
          return;
        }
        if (
          !previous ||
          !matches(previous, identity) ||
          previous.status !== 'ready' ||
          previous.revision !== identity.revision
        )
          return;
        if (scoped) {
          if (
            !(await scoped.ready(identity, sql, identity.revision)) ||
            !(await scoped.claim(identity, sql, claim))
          )
            return;
        }
        const updated = await sql.execute(
          `UPDATE conversation_operation_journal SET status = 'pending', revision = revision + 1, claim = ?
          WHERE request_id = ? AND run_id = ? AND operation_id = ? AND status = 'ready' AND revision = ?`,
          [claim, ...keys(identity), identity.revision],
        );
        if (updated.rowsAffected === 1) result = { status: 'claimed', claim };
      });
      return result;
    },
    async closeUnknownExternal(identity, current) {
      return (await settle({ ...identity, result: '' }, current)) === 'durable';
    },
    async complete(identity) {
      return (await settle(identity)) === 'durable';
    },
  };
}
