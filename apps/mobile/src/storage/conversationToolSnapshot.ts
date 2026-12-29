import type { SourceOpenTiming } from '../providers/sourceOpenDiagnostic';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { committedPeriodReadOperation } from './committedPeriodReadOperation';
import {
  createReadOnlyPeriodValidation,
  type ReadOnlyPeriodValidation,
} from './readOnlyPeriodValidation';
import {
  createConversationToolEventBuffer,
  projectConversationToolEvent,
} from '@orot/agent-runtime';
import { conversationSelectedIds } from './conversationSelectedIds';
import {
  assertToolLineage,
  decodeToolLineage,
  prepareToolLineageIndex,
} from './conversationToolLineage';
import { legacyToolPeriodAvailable } from './legacyToolPeriodQuarantine';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { hasOutdatedToolPeriod } from './outdatedToolPeriod';
import type { StoredConversationToolTurn } from './conversationToolEventStorage';

const canceledSourceProof = Symbol();

/** Snapshot unavailable source state without turning a recoverable read failure into a durable policy. */
export function conversationToolSnapshotReader(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  operation?: ReturnType<typeof committedPeriodReadOperation>,
) {
  return async (
    sessionId: string,
    expectedVersion?: number,
    selectedIds?: readonly string[],
    strictSources = false,
    call?: { readonly runId: string; readonly callId: string },
    timing?: SourceOpenTiming,
    signal?: AbortSignal,
  ) => {
    const empty = { items: [], unavailable: [] };
    if (signal?.aborted) return empty;
    await ensure();
    if (signal?.aborted) return empty;
    const checkCurrent = () => {
      if (signal?.aborted) throw canceledSourceProof;
    };
    const selected = conversationSelectedIds('e.message_id', selectedIds);
    const turns = new Map<
      string,
      {
        createdAt: string;
        events: ReturnType<typeof createConversationToolEventBuffer>;
        lineages: StoredConversationToolTurn['lineages'][number][];
      }
    >();
    const unavailable: {
      messageId: string;
      createdAt: string;
      reason: 'source_unavailable' | 'unverifiable_legacy_period';
    }[] = [];
    let enter: (() => void) | undefined;
    let settle: (() => void) | undefined;
    const work = async (
      tx: SqlExecutor,
      calculate?: ReadOnlyPeriodValidation,
    ) => {
      enter?.();
      checkCurrent();
      settle = timing?.span('source_open_db_work');
      // Share calculated values only inside an owned history operation. Strict/live
      // reads keep their existing independent source validation and rollback path.
      const validatePeriod = calculate
        ? createReadOnlyPeriodValidation(tx, calculate)
        : undefined;
      // An empty event list must still prove that the session lease is live.
      if (expectedVersion !== undefined) {
        const lease = await tx.execute(
          'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 0 AND s.version = ?',
          [sessionId, expectedVersion],
        );
        if (!lease.rows.length) throw new Error('Conversation is unavailable.');
      }
      const result = await tx.execute(
        `SELECT e.message_id, e.created_at, e.event_json, l.sources_json FROM conversation_tool_events e JOIN conversation_artifact_sessions s ON s.id = e.session_id AND s.hidden = 0 JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation LEFT JOIN conversation_tool_lineage l ON l.session_id = e.session_id AND l.run_id = e.run_id AND l.call_id = e.call_id WHERE e.session_id = ?${selected.clause}${call ? ' AND e.run_id = ? AND e.call_id = ?' : ''} ORDER BY e.created_at, e.message_id, e.run_id, e.call_id`,
        [
          sessionId,
          ...selected.parameters,
          ...(call ? [call.runId, call.callId] : []),
        ],
      );
      const candidates: {
        row: (typeof result.rows)[number];
        event: NonNullable<ReturnType<typeof projectConversationToolEvent>>;
        lineage: ReturnType<typeof decodeToolLineage>;
      }[] = [];
      for (const row of result.rows) {
        checkCurrent();
        const event = projectConversationToolEvent(
          JSON.parse(String(row.event_json)),
        );
        if (!event) throw new Error('Stored tool event is invalid.');
        const lineage = decodeToolLineage(
          row.sources_json ? JSON.parse(String(row.sources_json)) : [],
          event,
          {
            messageId: String(row.message_id),
            sessionId,
            createdAt: String(row.created_at),
          },
        );
        await prepareToolLineageIndex(sessionId, event, lineage.sources)(tx);
        checkCurrent();
        if (
          !(await legacyToolPeriodAvailable(
            tx,
            [sessionId, event.operationRunId, event.callId],
            lineage.sources,
          ))
        ) {
          unavailable.push({
            messageId: String(row.message_id),
            createdAt: String(row.created_at),
            reason: 'unverifiable_legacy_period',
          });
          continue;
        }
        candidates.push({ row, event, lineage });
      }
      // History-only tool notices remain ephemeral, but existing exact-parent memory audit
      // decisions commit just as in artifact/memory reads. Do not suppress that established policy.
      // Strict callers still throw the original error and roll back the outer transaction.
      for (const { row, event, lineage } of candidates) {
        checkCurrent();
        try {
          await assertToolLineage(tx, database, lineage, false, validatePeriod);
        } catch (error) {
          if (
            error instanceof RetainedSourceInvalidError &&
            (await hasOutdatedToolPeriod(tx, lineage.sources))
          )
            continue;
          if (strictSources || !(error instanceof RetainedSourceInvalidError))
            throw error;
          unavailable.push({
            messageId: String(row.message_id),
            createdAt: String(row.created_at),
            reason: 'source_unavailable',
          });
          continue;
        }
        checkCurrent();
        const messageId = String(row.message_id);
        let turn = turns.get(messageId);
        if (!turn) {
          turn = {
            createdAt: '',
            events: createConversationToolEventBuffer(),
            lineages: [],
          };
          turns.set(messageId, turn);
        }
        turn.createdAt = String(row.created_at);
        turn.events.add(event);
        turn.lineages.push({
          runId: event.operationRunId,
          callId: event.callId,
          sources: lineage.sources,
        });
      }
      checkCurrent();
    };
    if (operation?.active && !strictSources)
      await operation.run(work, { rollbackOnFailure: true });
    else {
      enter = timing?.span('source_open_db_admission');
      try {
        await database.transaction(work);
      } catch (error) {
        if (error === canceledSourceProof) return empty;
        throw error;
      } finally {
        settle?.();
      }
    }
    if (signal?.aborted) return empty;
    // One unavailable call withholds its whole turn; no sibling payload can leak via that notice.
    return {
      items: [...turns]
        .filter(
          ([messageId]) =>
            !unavailable.some(item => item.messageId === messageId),
        )
        .map(([messageId, turn]) => ({
          messageId,
          createdAt: turn.createdAt,
          toolEvents: turn.events.sorted(),
          lineages: turn.lineages,
        })),
      unavailable,
    };
  };
}
