import { conversationMaterialKind } from './conversationMaterialKind';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import { conversationCatalogExclusions } from './conversationCatalogExclusions';
type Lease = Readonly<{ id: string; version: number }>;

/** Only consider persisted typed completions from the exact attached session,
 * or, for At a Glance's latest lookup, from any visible session of the current
 * generation. Archive prose and catalog labels are not authority. */
const typedCandidates = (
  all: boolean,
) => `SELECT a.id, a.created_at, s.id AS session_id, s.version
  FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id${all ? '' : ' AND s.version=?'} AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
  WHERE ${all ? 'NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)' : 'a.session_id=?'} AND
    CASE WHEN json_valid(a.result_json)
      THEN json_type(a.result_json, '$.possibilityConversationOnly') IS NULL AND
        (json_type(a.result_json, '$.possibilityOriginal') IS NOT NULL
        OR (? = 'overview' AND json_type(a.result_json, '$.possibilityOverviewOriginal') IS NOT NULL))
      ELSE 0 END`;

/** How many candidates At a Glance reads at a time. Not a limit: it asks for the
 * next page until a report can be shown or none is left. */
export const possibilityCandidatePage = 16;

/** Strict callers take the newest candidate only. At a Glance gets one page,
 * newest first, of those older than `after`.
 * Order both formats in SQLite so IDs use the same collation on a timestamp
 * tie. Only the selected identity passes to the existing protected proof. */
export async function selectPossibilityCandidates(
  tx: SqlExecutor,
  lease: Lease | undefined,
  presentation: 'strict' | 'overview',
  after?: Readonly<Record<string, SqlValue>>,
) {
  const typedArgs = lease
    ? [lease.version, lease.id, presentation]
    : [presentation];
  if (presentation === 'strict')
    return (
      await tx.execute(
        `${typedCandidates(!lease)} ORDER BY a.created_at DESC, a.id DESC LIMIT 1`,
        typedArgs,
      )
    ).rows;
  const excludedTable = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [conversationCatalogExclusions],
  );
  const visible = excludedTable.rows.length
    ? `AND NOT EXISTS (SELECT 1 FROM ${conversationCatalogExclusions} e WHERE e.artifact_id=a.id)`
    : '';
  const { rows } = await tx.execute(
    `SELECT id, created_at, session_id, version FROM (
     ${typedCandidates(!lease)}
     UNION ALL
     SELECT a.id, a.created_at, s.id, s.version FROM conversation_artifacts a
     JOIN conversation_completions c ON c.message_id=a.id AND c.request_id=a.id AND c.session_id=a.session_id
     JOIN conversation_requests r ON r.id=c.request_id AND r.session_id=a.session_id AND r.created_at=a.created_at
     JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.version=r.session_version
     JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
     WHERE ${lease ? 's.id=? AND s.version=? AND ' : ''}s.hidden=0
       AND r.status='completed' AND r.input_json IS NULL AND r.interruption_reason IS NULL
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id=a.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)
       AND CASE WHEN json_valid(a.result_json) THEN
         (${conversationMaterialKind()})='possibilities'
         AND json_type(a.result_json, '$.possibilityOriginal') IS NULL
         AND json_type(a.result_json, '$.possibilityOverviewOriginal') IS NULL
       ELSE 0 END ${visible}
     )
     ${after ? 'WHERE (created_at, id) < (?, ?)' : ''}
     ORDER BY created_at DESC, id DESC LIMIT ${possibilityCandidatePage}`,
    [
      ...typedArgs,
      ...(lease ? [lease.id, lease.version] : []),
      ...(after ? [after.created_at!, after.id!] : []),
    ],
  );
  return rows;
}
