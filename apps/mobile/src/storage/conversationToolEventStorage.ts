import { boundConversationToolReads } from './boundConversationToolReads';
import {
  beginToolEventWriteStage,
  observeToolEventTransaction,
  rejectToolEventEntry,
} from './toolEventWriteDiagnostic';
import { toolEventRecovery } from './toolEventRecovery';
import {
  legacyToolPeriodAvailable,
  markToolPeriodPolicy,
  unavailableToolMetadata,
} from './legacyToolPeriodQuarantine';
import { conversationToolSnapshotReader } from './conversationToolSnapshot';
import type { SqlDatabase } from '@orot/storage';
import {
  inspectConversationToolEvent,
  mergeConversationToolEvents,
  projectConversationToolEvent,
  type ConversationToolEvent,
} from '@orot/agent-runtime';
import {
  assertToolLineage,
  decodeToolLineage,
  prepareToolLineageIndex,
  type ToolLineage,
} from './conversationToolLineage';

export interface StoredConversationToolTurn {
  readonly messageId: string;
  readonly createdAt: string;
  readonly toolEvents: readonly ConversationToolEvent[];
  readonly lineages: readonly {
    readonly runId: string;
    readonly callId: string;
    readonly sources: ToolLineage;
  }[];
}

// Only factory-created strict readers may grant batched capture authority.
const strictReaders = new WeakSet<object>();
const strictCallReaders = new WeakSet<object>();

export function isOwnedConversationToolCallReader(reader: unknown): boolean {
  return typeof reader === 'function' && strictCallReaders.has(reader);
}
export function isOwnedConversationToolReader(reader: unknown): boolean {
  return typeof reader === 'function' && strictReaders.has(reader);
}

/** Tool calls share the encrypted conversation session lease and deletion lifecycle. */
export function createConversationToolEventStorage(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  const readSnapshot = conversationToolSnapshotReader(database, ensure);
  const storage = {
    readUnavailableToolMetadata: unavailableToolMetadata(database, ensure),
    /** A source that cannot be retained must not leave a permanently running call. */
    async discardToolEvent(input: {
      sessionId: string;
      messageId: string;
      sessionVersion: number;
      operationRunId: string;
      callId: string;
    }) {
      await ensure();
      await database.transaction(async tx => {
        const session = await tx.execute(
          'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 0 AND s.version = ?',
          [input.sessionId, input.sessionVersion],
        );
        if (!session.rows.length)
          throw new Error('Conversation is unavailable.');
        const call = await tx.execute(
          'SELECT message_id FROM conversation_tool_events WHERE session_id = ? AND run_id = ? AND call_id = ?',
          [input.sessionId, input.operationRunId, input.callId],
        );
        if (call.rows.length && call.rows[0]?.message_id !== input.messageId)
          throw new Error('Tool call belongs to a different message.');
        await tx.execute(
          'DELETE FROM conversation_tool_events WHERE session_id = ? AND message_id = ? AND run_id = ? AND call_id = ?',
          [
            input.sessionId,
            input.messageId,
            input.operationRunId,
            input.callId,
          ],
        );
        await tx.execute(
          'INSERT OR IGNORE INTO conversation_tool_removed_calls VALUES (?, ?, ?)',
          [input.sessionId, input.operationRunId, input.callId],
        );
      });
    },
    async appendToolEvent(input: {
      sessionId: string;
      messageId: string;
      createdAt: string;
      sessionVersion: number;
      event: ConversationToolEvent;
      dependencies?: ToolLineage;
    }) {
      const { sessionId, sessionVersion, messageId, createdAt } = input;
      const identity = { sessionId, messageId, createdAt };
      const event = inspectConversationToolEvent(input.event);
      if (typeof event === 'string') rejectToolEventEntry(event);
      if (!messageId || messageId.length > 200)
        rejectToolEventEntry('message_id');
      if (
        !Number.isFinite(Date.parse(createdAt)) ||
        new Date(createdAt).toISOString() !== createdAt
      )
        rejectToolEventEntry('created_at');
      const finishSetup = beginToolEventWriteStage('setup');
      try {
        await ensure();
        finishSetup?.('completed');
      } catch (error) {
        finishSetup?.('failed');
        throw error;
      }
      const finishDecode = beginToolEventWriteStage('decode');
      let lineage;
      let indexLineage;
      let lineageJson;
      try {
        lineage = decodeToolLineage(input.dependencies ?? [], event, identity);
        // These detached bindings depend only on the decoded event. Prior event
        // ownership, freshness and all writes still share the same transaction.
        lineageJson = JSON.stringify(lineage.sources);
        indexLineage = prepareToolLineageIndex(
          sessionId,
          event,
          lineage.sources,
        );
        finishDecode?.('completed');
      } catch (error) {
        finishDecode?.('failed');
        throw error;
      }
      await observeToolEventTransaction(database, async tx => {
        // A missing row denies the owner. An admitted owner with no prior event
        // has a null event ID from the left join, so it can start a new call.
        const prior = await tx.execute(
          `SELECT e.message_id, e.created_at, e.event_json, l.sources_json, p.status AS period_policy
           FROM conversation_artifact_sessions s
           JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
           LEFT JOIN conversation_tool_events e ON e.session_id = s.id AND e.run_id = ? AND e.call_id = ?
           LEFT JOIN conversation_tool_lineage l ON l.session_id = e.session_id AND l.run_id = e.run_id AND l.call_id = e.call_id
           LEFT JOIN tool_period_policy p ON p.session_id = e.session_id AND p.run_id = e.run_id AND p.call_id = e.call_id
           WHERE s.id = ? AND s.hidden = 0 AND s.version = ?
             AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = ?)
             AND NOT EXISTS (SELECT 1 FROM conversation_tool_removed_calls r WHERE r.session_id = s.id AND r.run_id = ? AND r.call_id = ?)`,
          [
            event.operationRunId,
            event.callId,
            sessionId,
            sessionVersion,
            messageId,
            event.operationRunId,
            event.callId,
          ],
        );
        const admitted = prior.rows[0];
        if (!admitted) throw new Error('Conversation is unavailable.');
        const row = admitted.message_id === null ? undefined : admitted;
        if (
          row &&
          (row.message_id !== messageId || row.created_at !== createdAt)
        )
          throw new Error('Tool call belongs to a different message.');
        const old = row
          ? projectConversationToolEvent(JSON.parse(String(row.event_json)))
          : null;
        if (row && !old) throw new Error('Stored tool event is invalid.');
        if (
          old &&
          !(await legacyToolPeriodAvailable(
            tx,
            [sessionId, event.operationRunId, event.callId],
            decodeToolLineage(
              JSON.parse(String(row?.sources_json ?? '[]')),
              old,
              identity,
            ).sources,
            { status: row?.period_policy },
          ))
        )
          throw new Error('The legacy tool result must be regenerated.');
        const merged = mergeConversationToolEvents(old ? [old] : [], event)[0]!;
        // Validate the exact source revisions under the same lease as the event write.
        if (!old || (old.status === 'started' && event.status !== 'started')) {
          const finishValidation =
            beginToolEventWriteStage('lineage_validation');
          try {
            await assertToolLineage(tx, database, lineage, true);
            finishValidation?.('completed');
          } catch (error) {
            finishValidation?.('failed');
            throw error;
          }
        }
        await tx.execute(
          'INSERT INTO conversation_tool_events (session_id, message_id, created_at, run_id, call_id, event_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (session_id, run_id, call_id) DO UPDATE SET event_json = excluded.event_json',
          [
            sessionId,
            messageId,
            createdAt,
            event.operationRunId,
            event.callId,
            JSON.stringify(merged),
          ],
        );
        // Readers already treat missing lineage as empty. Keep the started
        // event and its policy marker, but avoid writing a redundant empty row.
        const omitEmptyStart =
          !old && event.status === 'started' && lineage.sources.length === 0;
        if (
          !omitEmptyStart &&
          (!old || (old.status === 'started' && event.status !== 'started'))
        )
          await tx.execute(
            'INSERT OR REPLACE INTO conversation_tool_lineage (session_id, run_id, call_id, sources_json) VALUES (?, ?, ?, ?)',
            [sessionId, event.operationRunId, event.callId, lineageJson],
          );
        if (!old || (old.status === 'started' && event.status !== 'started'))
          await indexLineage(tx);
        // Existing events read this marker above, and legacy backfill writes it.
        if (!old)
          await markToolPeriodPolicy(
            tx,
            [sessionId, event.operationRunId, event.callId],
            true,
          );
      });
    },
    recoverInterruptedToolEvents: toolEventRecovery(database, ensure),
    readToolTurnsSnapshot: readSnapshot,
    ...boundConversationToolReads(readSnapshot),
  };
  strictReaders.add(storage.readToolTurns);
  strictCallReaders.add(storage.readToolCall);
  return storage;
}
