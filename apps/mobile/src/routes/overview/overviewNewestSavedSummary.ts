import type { SqlExecutor } from '@orot/storage';

type Lease = { readonly id: string; readonly version: number };
type Located = { readonly id: string; readonly lease: Lease };

/** How many newest Summaries At a Glance tries before it shows none. */
export const overviewSummaryCandidateLimit = 16;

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
  ORDER BY a.created_at DESC, a.id DESC LIMIT ${overviewSummaryCandidateLimit}
) n`;

/** Locate identity only. At a Glance shows the latest saved Summary whichever
 * model's conversation saved it (#3150); the session-scoped presentation
 * reader then reads that committed row as saved. `older` lists the next
 * newest, newest first, for when the reader cannot show the first (#3150).
 * Throws when the attached lease is no longer readable. */
export async function locateNewestOverviewSummary(
  tx: SqlExecutor,
  lease: Lease,
): Promise<(Located & { readonly older: readonly Located[] }) | null> {
  const { rows } = await tx.execute(newestSummary, [lease.id, lease.version]);
  if (!rows.length || rows.some(row => row.owner !== 1))
    throw new Error('The saved Summary owner retired.');
  const located: Located[] = [];
  for (const { id, session_id: sessionId, version } of rows)
    if (
      typeof id === 'string' &&
      id &&
      typeof sessionId === 'string' &&
      typeof version === 'number' &&
      Number.isSafeInteger(version)
    )
      located.push({ id, lease: { id: sessionId, version } });
  const [first, ...older] = located;
  return first ? { ...first, older } : null;
}
