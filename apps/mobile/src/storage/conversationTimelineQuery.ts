import type { SqlExecutor } from '@orot/storage';
import { unansweredConversationRequest } from './conversationRequestSchema';
import { removedMaterialQuestionCurrent } from './removedMaterialQuestion';
import { treatmentArtifactPredicate } from './treatmentSessionIdentity';

/** Time-ordered lookups for the two timeline sources that had none. The
 * others already have one: answers, photo replies, voice ends and unanswered
 * requests. */
export async function setupConversationTimelineIndexes(tx: SqlExecutor) {
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_tool_events_timeline ON conversation_tool_events (session_id, created_at, message_id)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_task_cards_timeline ON conversation_task_cards (session_id, created_at, id)',
  );
}

// ?1 session, ?2 version, ?3 display only, ?4-?6 cursor time, id and kind,
// ?7 rows this page needs, including the one that proves a next page.
const before = (time: string, id: string, kind: string) =>
  `(?4 IS NULL OR ${time} < ?4 OR (${time} = ?4 AND (${id} < ?5 OR (${id} = ?5 AND ${kind} < ?6))))`;
/** The same bound as an index range. Every text sorts below a blob. */
const fromCursor = (time: string) => `${time} <= coalesce(?4, x'')`;

/** An entry saved by several sources takes its time from the last of these. */
const toolTime = (id: string) =>
  `(SELECT MAX(n.created_at) FROM conversation_tool_events n WHERE n.session_id = ?1 AND n.message_id = ${id})`;
const requestShown = `${unansweredConversationRequest('r.')} AND (r.status = 'interrupted' OR ?3 = 1)`;
const requestTime = (id: string) =>
  `(SELECT r.created_at FROM conversation_requests r WHERE r.id = ${id} AND r.session_id = ?1 AND r.session_version = ?2 AND ${requestShown})`;
const removedTime = (id: string) =>
  `(SELECT q.created_at FROM conversation_removed_material_questions q WHERE q.id = ${id} AND q.session_id = ?1 AND ${removedMaterialQuestionCurrent})`;
const cardTime = (id: string) =>
  `(SELECT k.created_at FROM conversation_task_cards k WHERE k.session_id = ?1 AND k.id = ${id})`;
const voiceTime = (id: string) =>
  `(SELECT v.created_at FROM conversation_voice_end_markers v WHERE v.session_id = ?1 AND v.id = ${id})`;

/** Each source gives its newest ?7 rows below the cursor, so the page costs
 * the same in a short and a long conversation. A row that another source
 * dates later still counts toward that limit: its entry is on this page at
 * least as high. A row whose entry is dated earlier, or belongs to an earlier
 * page, is left to the source that dates it. */
const counted = (own: string, shown: string, id: string, kind: string) =>
  `coalesce(${shown} >= ${own} AND ${before(shown, id, kind)}, 1)`;

const treatment = `(${treatmentArtifactPredicate})`;
const answerId = `CASE WHEN ${treatment} THEN 'treatment:' || a.id ELSE a.id END`;
const answerKind = `CASE WHEN ${treatment} THEN 'task' ELSE 'turn' END`;

/** Entry ids, times and kinds only; no answer body leaves this statement. */
export function conversationTimelineSql(displayOnly: boolean) {
  const laterTurn = (id: string, ...times: string[]) =>
    `coalesce(${[...(displayOnly ? [removedTime(id)] : []), requestTime(id), ...times, 'NULL'].join(', ')})`;
  const photos = `UNION ALL SELECT * FROM (SELECT p.id, p.created_at, 'turn', 1 FROM conversation_direct_photo_replies p
      WHERE p.session_id = ?1 AND ${fromCursor('p.created_at')} AND ${before('p.created_at', 'p.id', "'turn'")}
        AND ${counted('p.created_at', laterTurn('p.id', toolTime('p.id')), 'p.id', "'turn'")}
      ORDER BY p.created_at DESC, p.id DESC LIMIT ?7)`;
  const removed = `UNION ALL SELECT q.id, q.created_at, 'turn', 4 FROM conversation_removed_material_questions q
      WHERE q.session_id = ?1 AND ${removedMaterialQuestionCurrent}`;
  return `SELECT * FROM (WITH candidates(id, created_at, kind, priority) AS (
    SELECT * FROM (SELECT ${answerId} AS entry, a.created_at, ${answerKind}, 1 FROM conversation_artifacts a
      WHERE a.session_id = ?1 AND ${fromCursor('a.created_at')} AND ${before('a.created_at', answerId, answerKind)}
        AND CASE WHEN ${treatment}
          THEN ${counted('a.created_at', `coalesce(${voiceTime("'treatment:' || a.id")}, ${cardTime("'treatment:' || a.id")})`, "'treatment:' || a.id", "'task'")}
          ELSE ${counted('a.created_at', laterTurn('a.id', toolTime('a.id')), 'a.id', "'turn'")} END
      ORDER BY a.created_at DESC, entry DESC LIMIT ?7)
    ${displayOnly ? `${photos} ${removed}` : ''}
    UNION ALL SELECT * FROM (SELECT t.message_id, t.created_at, 'turn', 2 FROM conversation_tool_events t
      WHERE t.session_id = ?1 AND ${fromCursor('t.created_at')} AND ${before('t.created_at', 't.message_id', "'turn'")}
        AND NOT EXISTS (SELECT 1 FROM conversation_tool_events n WHERE n.session_id = ?1 AND n.message_id = t.message_id
          AND (n.created_at > t.created_at OR (n.created_at = t.created_at AND n.rowid > t.rowid)))
        AND ${counted('t.created_at', laterTurn('t.message_id'), 't.message_id', "'turn'")}
      ORDER BY t.created_at DESC, t.message_id DESC LIMIT ?7)
    UNION ALL SELECT * FROM (SELECT r.id, r.created_at, 'turn', 3 FROM conversation_requests r
      WHERE r.session_id = ?1 AND r.session_version = ?2 AND ${requestShown}
        AND ${fromCursor('r.created_at')} AND ${before('r.created_at', 'r.id', "'turn'")}
      ORDER BY r.created_at DESC, r.id DESC LIMIT ?7)
    UNION ALL SELECT * FROM (SELECT k.id, k.created_at, 'task', 2 FROM conversation_task_cards k
      WHERE k.session_id = ?1 AND ${fromCursor('k.created_at')} AND ${before('k.created_at', 'k.id', "'task'")}
        AND ${counted('k.created_at', voiceTime('k.id'), 'k.id', "'task'")}
      ORDER BY k.created_at DESC, k.id DESC LIMIT ?7)
    UNION ALL SELECT * FROM (SELECT v.id, v.created_at, 'task', 3 FROM conversation_voice_end_markers v
      WHERE v.session_id = ?1 AND ${fromCursor('v.created_at')} AND ${before('v.created_at', 'v.id', "'task'")}
      ORDER BY v.created_at DESC, v.id DESC LIMIT ?7)
  ), chosen AS (
    SELECT id, created_at, kind, ROW_NUMBER() OVER (PARTITION BY id, kind ORDER BY priority DESC) AS rank FROM candidates
  ) SELECT id, created_at, kind FROM chosen WHERE rank = 1 AND ${before('created_at', 'id', 'kind')}
    ORDER BY created_at DESC, id DESC, kind DESC LIMIT ?7)`;
}
