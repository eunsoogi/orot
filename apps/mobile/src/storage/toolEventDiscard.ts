import type { SqlDatabase } from '@orot/storage';
import {
  projectConversationToolEvent,
  type ConversationToolEvent,
} from '@orot/agent-runtime';
/** A source that cannot be retained must not leave a permanently running call. */
export function createToolEventDiscard(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return async function discardToolEvent(input: {
    sessionId: string;
    messageId: string;
    sessionVersion: number;
    operationRunId: string;
    callId: string;
    started?: { createdAt: string; event: ConversationToolEvent };
  }) {
    await ensure();
    await database.transaction(async tx => {
      const session = await tx.execute(
        'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 0 AND s.version = ?',
        [input.sessionId, input.sessionVersion],
      );
      if (!session.rows.length) throw new Error('Conversation is unavailable.');
      const call = await tx.execute(
        'SELECT message_id, created_at, event_json FROM conversation_tool_events WHERE session_id = ? AND run_id = ? AND call_id = ?',
        [input.sessionId, input.operationRunId, input.callId],
      );
      if (call.rows.length && call.rows[0]?.message_id !== input.messageId)
        throw new Error('Tool call belongs to a different message.');
      if (input.started) {
        // A delayed rejection must never erase a terminal call or another turn.
        const row = call.rows[0];
        if (!row || row.created_at !== input.started.createdAt) return;
        const prior = projectConversationToolEvent(
          JSON.parse(String(row.event_json)),
        );
        const { event } = input.started;
        if (
          prior?.status !== 'started' ||
          prior.toolName !== event.toolName ||
          prior.order !== event.order ||
          prior.inputSummary.sourceKind !== event.inputSummary.sourceKind
        )
          return;
      }
      await tx.execute(
        'DELETE FROM conversation_tool_events WHERE session_id = ? AND message_id = ? AND run_id = ? AND call_id = ?',
        [input.sessionId, input.messageId, input.operationRunId, input.callId],
      );
      await tx.execute(
        'INSERT OR IGNORE INTO conversation_tool_removed_calls VALUES (?, ?, ?)',
        [input.sessionId, input.operationRunId, input.callId],
      );
    });
  };
}
