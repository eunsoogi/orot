import type { SqlExecutor } from '@orot/storage';

type Lease = { readonly id: string; readonly version: number };

const visibleSession = `JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
  WHERE s.hidden=0
  AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)`;

// One statement: whether the attached lease is still readable, and the newest
// typed Summary of any visible conversation in the current generation. A
// failed proof must not be mistaken for an empty authorized lease.
const newestSummary = `SELECT EXISTS (
  SELECT 1 FROM conversation_artifact_sessions s ${visibleSession}
  AND s.id=? AND s.version=?
) AS owner, n.id, n.session_id, n.version
FROM (SELECT 1) LEFT JOIN (
  SELECT a.id, a.session_id, s.version FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id ${visibleSession}
  AND CASE WHEN json_valid(a.result_json) THEN
    json_type(a.result_json, '$.healthSummary') IS NOT NULL AND
    json_extract(a.result_json, '$.status')='complete' ELSE 0 END
  AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
  AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)
  ORDER BY a.created_at DESC, a.id DESC LIMIT 1
) n`;

/** Locate identity only. At a Glance shows the latest saved Summary whichever
 * model's conversation saved it (#3150); the session-scoped presentation
 * reader then reads that committed row as saved. Throws when the attached
 * lease is no longer readable. */
export async function locateNewestOverviewSummary(
  tx: SqlExecutor,
  lease: Lease,
): Promise<{ id: string; lease: Lease } | null> {
  const { rows } = await tx.execute(newestSummary, [lease.id, lease.version]);
  const row = rows[0];
  if (rows.length !== 1 || row?.owner !== 1)
    throw new Error('The saved Summary owner retired.');
  const { id, session_id: sessionId, version } = row;
  return typeof id === 'string' &&
    id &&
    typeof sessionId === 'string' &&
    typeof version === 'number' &&
    Number.isSafeInteger(version)
    ? { id, lease: { id: sessionId, version } }
    : null;
}
