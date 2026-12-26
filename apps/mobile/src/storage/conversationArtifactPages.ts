import { conversationSelectedIds } from './conversationSelectedIds';
import type { SqlExecutor } from '@orot/storage';
import { answerClosed } from './rewrittenAnswer';
import { treatmentArtifactPredicate } from './treatmentSessionIdentity';

/** Keyset paging keeps equal timestamps ordered without dropping older turns.
 * A closed answer is absent, so it does not make its session unavailable. */
export async function listConversationArtifactPage(
  database: SqlExecutor,
  sessionId: string,
  cursor?: { readonly createdAt: string; readonly id: string },
  limit = 50,
  kind: 'conversation' | 'treatment' = 'conversation',
  ids?: readonly string[],
) {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    (cursor &&
      (!cursor.id ||
        !Number.isFinite(Date.parse(cursor.createdAt)) ||
        new Date(cursor.createdAt).toISOString() !== cursor.createdAt))
  )
    throw new RangeError('Invalid conversation page.');
  const selected = conversationSelectedIds('a.id', ids);
  const result = await database.execute(
    `SELECT a.id, a.created_at FROM conversation_artifacts a
      JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
      JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
      WHERE a.session_id = ?${selected.clause} AND ${kind === 'treatment' ? treatmentArtifactPredicate : `NOT (${treatmentArtifactPredicate})`}
      AND NOT ${answerClosed('a')}
      AND a.created_at = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(a.created_at))
      AND (? IS NULL OR a.created_at < ? OR (a.created_at = ? AND a.id < ?))
      ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    [
      sessionId,
      ...selected.parameters,
      cursor?.createdAt ?? null,
      cursor?.createdAt ?? null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      limit + 1,
    ],
  );
  const items = result.rows.slice(0, limit).map(row => {
    if (typeof row.id !== 'string' || typeof row.created_at !== 'string')
      throw new Error('Invalid conversation metadata.');
    return { id: row.id, createdAt: row.created_at };
  });
  return {
    items,
    nextCursor: result.rows.length > limit ? (items.at(-1) ?? null) : null,
  };
}
