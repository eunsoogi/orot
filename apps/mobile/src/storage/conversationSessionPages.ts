import type { SqlExecutor } from '@orot/storage';
import {
  canonicalActivityTime,
  conversationSessionActivity,
} from './conversationSessionList';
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
  // Settled sessions come from the activity index; sessions marked pending by a
  // write in the same commit are computed from their rows, so both agree.
  const sessionFilter = `s.hidden = 0 AND typeof(s.id) = 'text' AND length(s.id) > 0
       AND s.id NOT LIKE ?
       AND typeof(s.version) = 'integer' AND s.version BETWEEN 0 AND 9007199254740991`;
  const pending = '(SELECT session_id FROM conversation_session_list_pending)';
  const after = (time: string, id: string) =>
    `(? IS NULL OR ${time} < ? OR (${time} = ? AND ${id} < ?))`;
  const page = [
    cursor?.updatedAt ?? null,
    cursor?.updatedAt ?? null,
    cursor?.updatedAt ?? null,
    cursor?.id ?? null,
  ];
  // The first page also counts every listed conversation, so History can show
  // the same total as main before later pages are read.
  const total = `(SELECT count(*) FROM conversation_session_list l
       CROSS JOIN conversation_artifact_sessions s ON s.id = l.session_id
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE ${sessionFilter}
         AND NOT EXISTS (SELECT 1 FROM conversation_session_list_pending p WHERE p.session_id = l.session_id))
     + (SELECT count(*) FROM (SELECT s.id FROM conversation_artifact_sessions s
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       JOIN (${conversationSessionActivity(pending)}) a ON a.session_id = s.id
       WHERE ${sessionFilter}
         AND s.id IN ${pending}
         AND ${canonicalActivityTime('a.created_at')}
       GROUP BY s.id, s.version)) AS total`;
  const result = await database.execute(
    `SELECT id, version, updated_at${cursor ? '' : `, ${total}`} FROM (
     SELECT * FROM (SELECT s.id, s.version, l.updated_at
       FROM conversation_session_list l
       JOIN conversation_artifact_sessions s ON s.id = l.session_id
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE ${sessionFilter}
         AND NOT EXISTS (SELECT 1 FROM conversation_session_list_pending p WHERE p.session_id = l.session_id)
         AND ${after('l.updated_at', 'l.session_id')}
       ORDER BY l.updated_at DESC, l.session_id DESC LIMIT ?)
     UNION ALL
     SELECT * FROM (SELECT s.id, s.version, MAX(a.created_at) AS updated_at
     FROM conversation_artifact_sessions s
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
     JOIN (${conversationSessionActivity(pending)}) a ON a.session_id = s.id
     WHERE ${sessionFilter}
       AND s.id IN ${pending}
       AND ${canonicalActivityTime('a.created_at')}
     GROUP BY s.id, s.version
     HAVING ${after('MAX(a.created_at)', 's.id')}
     ORDER BY updated_at DESC, s.id DESC LIMIT ?)
     ) ORDER BY updated_at DESC, id DESC LIMIT ?`,
    [
      ...(cursor
        ? []
        : [`${treatmentSessionPrefix}%`, `${treatmentSessionPrefix}%`]),
      `${treatmentSessionPrefix}%`,
      ...page,
      limit + 1,
      `${treatmentSessionPrefix}%`,
      ...page,
      limit + 1,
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
  const count = result.rows[0]?.total;
  return {
    items,
    ...(cursor
      ? {}
      : {
          total:
            typeof count === 'number' && Number.isSafeInteger(count)
              ? count
              : 0,
        }),
    nextCursor:
      result.rows.length > limit && last
        ? { id: last.id, updatedAt: last.updatedAt }
        : null,
  };
}
