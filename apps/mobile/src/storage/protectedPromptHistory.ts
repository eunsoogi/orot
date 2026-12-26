import {
  answerMarkedClosed,
  readClosedIn,
  readClosedToModelUse,
} from './closedToModelUse';
import type { SqlExecutor, SqlResult } from '@orot/storage';
import { inNewestSession } from './conversationSessionStarts';
import {
  SESSION_VOICE_DELIVERIES_SQL,
  VOICE_CALL_LEFT_OUT_SQL,
  VOICE_CALL_READING_SQL,
  voiceCallMarkerSql,
  voiceCallPartReadable,
} from './voiceCallLineage';
import {
  inConversationOrder,
  voiceCallPromptRow,
} from './voiceCallPromptTurns';

export type HistoricalDialogueParent = Readonly<{
  id: string;
  createdAt: string;
}>;
type PromptTurn = HistoricalDialogueParent & {
  readonly question: string;
  readonly answer: string;
  readonly transcriptPart?: true;
};

// The permanent artifact invalidation/deletion ledgers fence even update/restore
// ABA. This projection neither accepts evidence nor establishes source freshness.
const owner = `SELECT s.id FROM conversation_artifact_sessions s
 JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
 WHERE s.id=? AND s.version=? AND s.hidden=0
 AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id=s.id)`;
const document = `CASE WHEN json_valid(a.result_json) THEN a.result_json ELSE '{}' END`;
// Exclude heart-rate category and Overview heart-rate turns: their answers
// stay readable but are not reused as priorDialogue (see heartRateAnswerReuse).
const reusable = `NOT EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id=a.id AND r.session_id=a.session_id
   AND (r.status <> 'completed' OR r.input_json IS NOT NULL))
 AND NOT EXISTS (SELECT 1 FROM json_each(${document}, '$.sources') source
   WHERE json_type(source.value, '$.scope.window.typedHeartRateCategory') IS NOT NULL
      OR json_extract(source.value, '$.reference.locator.kind') IN (
        'overview_workout_heart_rate',
        'overview_heart_rate',
        'overview_heart_rate_comparison'
      ))`;

/** An answer that is closed, or was built on one that is, never goes back to a
 * model: its text may repeat what was removed (#3158, #4624). */
const open = 'a.id NOT IN (SELECT id FROM closed)';
export const CLOSED_PROMPT_TURNS_SQL =
  'closed(id) AS MATERIALIZED (SELECT value FROM json_each(?))';
/** Apply the same committed text scope before limiting the implicit window.
 * A retained legacy partial has no request checkpoint to reject it earlier. */
const committedText = `${reusable}
 AND json_extract(${document}, '$.id')=a.id
 AND json_extract(${document}, '$.sessionId')=a.session_id
 AND json_extract(${document}, '$.createdAt')=a.created_at
 AND json_extract(${document}, '$.status')='complete'
 AND json_type(${document}, '$.submittedInput') IS NULL
 AND json_type(${document}, '$.treatmentContext') IS NULL`;
const eligibleText = `${open} AND ${committedText}`;
/** Left out without a mark of its own: only the check for models closes it,
 * so the person reads no notice about it (#4624, decision 17). */
const quietlyClosed = `NOT (${open}) AND NOT ${answerMarkedClosed('a.id')} AND ${committedText}`;

/** Saved call captions of the active owner, joined to their call-end marker.
 * Removing the session, the marker or the caption row removes them here. */
export const PROTECTED_PROMPT_CALLS_SQL = `owner o
  JOIN conversation_voice_end_markers m ON m.session_id=o.id
  JOIN conversation_voice_observed_captions c ON c.session_id=m.session_id AND c.marker_id=m.id`;

/** Shared with the full-session prompt reader so both apply the same owner
 * and committed text eligibility. Alias `a` is a `conversation_artifacts` row.
 * Eligibility reads `CLOSED_PROMPT_TURNS_SQL`, which `closedPromptTurns` binds. */
export const PROTECTED_PROMPT_OWNER_SQL = owner;
export const closedPromptTurns = async (sql: SqlExecutor, sessionId: string) =>
  JSON.stringify(
    await readClosedIn(
      sql,
      `SELECT id FROM conversation_artifacts WHERE session_id = ?
        UNION ALL ${SESSION_VOICE_DELIVERIES_SQL}`,
      [sessionId, sessionId],
    ),
  );
export const PROTECTED_PROMPT_DOCUMENT_SQL = document;
export const PROTECTED_PROMPT_ELIGIBLE_SQL = eligibleText;
/** The committed text alone, for a reader that checks closed answers itself. */
export const PROTECTED_PROMPT_COMMITTED_SQL = committedText;

function quietTurns(rows: SqlResult['rows']) {
  const value = rows.find(row => typeof row.quiet_json === 'string');
  return JSON.parse(String(value?.quiet_json ?? '[]')) as readonly {
    readonly id: string;
    readonly question: string;
  }[];
}

export function createProtectedPromptHistory(
  database: SqlExecutor,
  ensure: () => Promise<void>,
) {
  const reader = {
    /** Detect an older eligible turn in the same snapshot without returning its text.
     * `expectedIds` may also name call-end markers, which return every saved
     * part of that call. The implicit window counts call parts like turns, in the newest session. */
    async readProtectedPromptHistoryWindow(
      sessionId: string,
      version: number,
      expectedIds: readonly string[],
      signal: AbortSignal,
      includeRecent = true,
    ) {
      if (signal.aborted) return null;
      await ensure();
      if (signal.aborted) return null;
      const closed = await closedPromptTurns(database, sessionId);
      if (signal.aborted) return null;
      const { rows } = await database.execute(
        `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}, wanted(id) AS (SELECT value FROM json_each(?)), lookahead AS (
          SELECT a.id, a.created_at FROM conversation_artifacts a JOIN owner o ON o.id=a.session_id
          WHERE ${eligibleText} AND ${inNewestSession('a')} AND ? = 1 AND NOT EXISTS (SELECT 1 FROM wanted)
          ORDER BY a.created_at DESC, a.id DESC LIMIT 5
        ), recent AS (
          SELECT id FROM lookahead ORDER BY created_at DESC, id DESC LIMIT 4
        ), selected AS (
          SELECT id FROM recent
          UNION SELECT id FROM wanted
        ), text_rows AS (
          SELECT a.id, a.created_at, json_extract(${document}, '$.question') AS question,
            json_extract(${document}, '$.answer') AS answer
          FROM selected v JOIN conversation_artifacts a ON a.id=v.id
          JOIN owner o ON o.id=a.session_id
          WHERE ${eligibleText}
        )
        SELECT r.id, r.created_at, r.question, r.answer,
          EXISTS(SELECT 1 FROM lookahead LIMIT 1 OFFSET 4) AS has_older_turns,
          (SELECT count(*) FROM (SELECT 1 FROM conversation_artifacts a WHERE a.session_id=o.id
            AND NOT EXISTS (SELECT 1 FROM wanted) AND ? = 1
            AND NOT ${answerMarkedClosed('a.id')} AND ${committedText} AND ${inNewestSession('a')} LIMIT 5)) AS recent_shown,
          (SELECT json_group_array(json_object('id', a.id, 'question', json_extract(${document}, '$.question')))
            FROM wanted w JOIN conversation_artifacts a ON a.id=w.id AND a.session_id=o.id
            WHERE ${quietlyClosed}) AS quiet_json,
          EXISTS(SELECT 1 FROM conversation_artifacts a WHERE a.session_id=o.id
            AND NOT (${open}) AND ${committedText} AND ${inNewestSession('a')})
            OR EXISTS(SELECT 1 FROM ${PROTECTED_PROMPT_CALLS_SQL} WHERE ${inNewestSession('m')} AND ${VOICE_CALL_LEFT_OUT_SQL}) AS has_closed_turns,
          NULL AS caption_json, NULL AS recorded, NULL AS cut FROM owner o
        LEFT JOIN text_rows r ON 1
        UNION ALL SELECT m.id, m.created_at, NULL, NULL, 0, 0, NULL, 0, c.caption_json, ${VOICE_CALL_READING_SQL} FROM ${PROTECTED_PROMPT_CALLS_SQL}
          WHERE m.id IN (SELECT id FROM wanted) OR (? = 1 AND NOT EXISTS (SELECT 1 FROM wanted) AND ${inNewestSession('m')}))`,
        [
          sessionId,
          version,
          closed,
          JSON.stringify([...new Set(expectedIds)]),
          Number(includeRecent),
          Number(includeRecent),
          Number(includeRecent),
        ],
      );
      if (signal.aborted || !rows.length) return null;
      const turns: PromptTurn[] = [];
      // The notice on the screen counts the whole call, as before the check.
      let calls = 0;
      for (const row of rows) {
        const call = voiceCallPromptRow(row);
        if (call) {
          turns.push(...call.turns);
          calls += call.parts;
        } else if (
          typeof row.id === 'string' &&
          typeof row.created_at === 'string' &&
          typeof row.question === 'string' &&
          typeof row.answer === 'string'
        )
          turns.push({
            id: row.id,
            createdAt: row.created_at,
            question: row.question,
            answer: row.answer,
          });
      }
      const ordered = inConversationOrder(turns);
      const window = expectedIds.length ? ordered : ordered.slice(-4);
      const recentShown = Math.max(
        ...rows.map(row => Number(row.recent_shown)),
      );
      return {
        turns: window,
        hasOlderEligibleTurns:
          window.length < ordered.length ||
          rows.some(row => row.has_older_turns === 1),
        /** A turn of this conversation, or a line of a call, is left out. */
        hasClosedTurns: rows.some(row => row.has_closed_turns === 1),
        /** Named turns that only the check for models leaves out. */
        quietlyClosed: quietTurns(rows),
        /** Whether older turns are left out of the turns that carry no mark
         * of their own. The notice on the screen counts those. */
        hasOlderShownTurns:
          !expectedIds.length &&
          (recentShown > 4 || Math.min(recentShown, 4) + calls > 4),
      };
    },
    /** Recheck only the active owner and admitted committed identities, never sources. */
    async protectedPromptHistoryIsCurrent(
      sessionId: string,
      version: number,
      parents: readonly HistoricalDialogueParent[],
      signal: AbortSignal,
    ) {
      if (signal.aborted) return false;
      await ensure();
      if (signal.aborted) return false;
      const ids = parents.map(({ id }) => id);
      const closed = await readClosedToModelUse(database, ids);
      if (signal.aborted || closed.size) return false;
      const { rows } = await database.execute(
        `SELECT * FROM (WITH owner AS (${owner}), wanted AS (
          SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.createdAt') AS created_at
          FROM json_each(?)
        )
        SELECT 1 AS current FROM owner o WHERE NOT EXISTS (
          SELECT 1 FROM wanted w WHERE NOT EXISTS (
            SELECT 1 FROM conversation_artifacts a
            WHERE a.session_id=o.id AND a.id=w.id AND a.created_at=w.created_at AND ${reusable}
          ) AND NOT EXISTS (
            SELECT 1 FROM conversation_voice_end_markers m
            JOIN conversation_voice_observed_captions c ON c.session_id=m.session_id AND c.marker_id=m.id
            WHERE m.session_id=o.id AND m.id=${voiceCallMarkerSql('w.id')} AND m.created_at=w.created_at
              AND ${voiceCallPartReadable('w.id', 'm.id')}
          )
        ))`,
        [sessionId, version, JSON.stringify(parents)],
      );
      return !signal.aborted && rows[0]?.current === 1;
    },
  };
  return {
    ...reader,
    /** Preserve the text-only result for existing explicit and archive readers. */
    async readProtectedPromptHistory(
      ...args: Parameters<typeof reader.readProtectedPromptHistoryWindow>
    ) {
      return (
        (await reader.readProtectedPromptHistoryWindow(...args))?.turns ?? null
      );
    },
  };
}
