import type { SqlExecutor } from '@orot/storage';
import { removedMaterialQuestionCurrent } from './removedMaterialQuestion';
import { treatmentSessionPrefix } from './treatmentSessionIdentity';

type SessionCursor = { readonly updatedAt: string; readonly id: string };

/** Live pages contain no private text; callers accumulating pages must deduplicate moved sessions. */
export async function listConversationSessionPage(
  database: SqlExecutor,
  cursor?: SessionCursor,
  limit = 50,
) {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    (cursor &&
      (!cursor.id ||
        !Number.isFinite(Date.parse(cursor.updatedAt)) ||
        new Date(cursor.updatedAt).toISOString() !== cursor.updatedAt))
  )
    throw new RangeError('Invalid conversation session page.');
  // A retained question can be the last visible turn. Match History's eligibility
  // before grouping sessions so pagination never exposes the deleted answer or question text.
  // CROSS JOIN keeps sessions as the outer loop so requests are found through
  // conversation_requests_session instead of scanning every saved request.
  const result = await database.execute(
    `SELECT s.id, s.version, MAX(a.created_at) AS updated_at
     FROM conversation_artifact_sessions s
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
     JOIN (SELECT session_id, created_at FROM conversation_artifacts
       UNION ALL SELECT q.session_id, q.created_at FROM conversation_removed_material_questions q
         WHERE ${removedMaterialQuestionCurrent}
       UNION ALL SELECT session_id, created_at FROM conversation_direct_photo_replies
       UNION ALL SELECT session_id, created_at FROM conversation_tool_events
       UNION ALL SELECT session_id, created_at FROM conversation_task_cards
       UNION ALL SELECT session_id, created_at FROM conversation_voice_end_markers INDEXED BY conversation_voice_end_markers_timeline
       UNION ALL SELECT r.session_id, r.created_at FROM conversation_artifact_sessions rs CROSS JOIN conversation_requests r ON r.session_id = rs.id AND r.session_version = rs.version WHERE r.status IN ('active', 'interrupted') OR (r.status = 'completed' AND r.local_outcome_json IS NOT NULL)) a ON a.session_id = s.id
     WHERE s.hidden = 0 AND typeof(s.id) = 'text' AND length(s.id) > 0
       AND s.id NOT LIKE ?
       AND typeof(s.version) = 'integer' AND s.version BETWEEN 0 AND 9007199254740991
       AND a.created_at = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(a.created_at))
     GROUP BY s.id, s.version
     HAVING (? IS NULL OR MAX(a.created_at) < ? OR (MAX(a.created_at) = ? AND s.id < ?))
     ORDER BY updated_at DESC, s.id DESC LIMIT ?`,
    [
      `${treatmentSessionPrefix}%`,
      cursor?.updatedAt ?? null,
      cursor?.updatedAt ?? null,
      cursor?.updatedAt ?? null,
      cursor?.id ?? null,
      limit + 1,
    ],
  );
  const items = result.rows.slice(0, limit).map(row => {
    if (
      typeof row.id !== 'string' ||
      typeof row.updated_at !== 'string' ||
      typeof row.version !== 'number' ||
      !Number.isSafeInteger(row.version) ||
      row.version < 0 ||
      !Number.isFinite(Date.parse(row.updated_at)) ||
      new Date(row.updated_at).toISOString() !== row.updated_at
    )
      throw new Error('Invalid conversation session metadata.');
    return { id: row.id, updatedAt: row.updated_at, version: row.version };
  });
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      result.rows.length > limit && last
        ? { id: last.id, updatedAt: last.updatedAt }
        : null,
  };
}
