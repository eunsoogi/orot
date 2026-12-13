import type { SqlExecutor } from '@orot/storage';

import { visibleSummary } from '../../storage/symptomSummaryQuarantine';
export class UnlinkedSummary extends Error {}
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
) AS owner, n.id, n.session_id, n.version,
(SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('standalone_summary_body_receipts','summary_period_policy')) AS schema_ready,
n.summary_id
FROM (SELECT 1) LEFT JOIN (
  SELECT a.id, a.session_id, s.version,json_extract(a.result_json,'$.healthSummary.summaryId') AS summary_id FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id ${visibleSession}
  AND CASE WHEN json_valid(a.result_json) THEN
    json_type(a.result_json, '$.healthSummary') IS NOT NULL AND
    json_extract(a.result_json, '$.status')='complete' ELSE 0 END
  AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
  AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)
  ORDER BY a.created_at DESC, a.id DESC LIMIT ${overviewSummaryCandidateLimit}
) n`;

// Absence of a turn never grants access to an orphan. Return a notice only.
// Even hidden and retired turns count as links, so they cannot be rediscovered.
const orphan = `SELECT 1 FROM (
 SELECT r.id,r.created_at FROM symptom_summary_runs r
 JOIN standalone_summary_body_receipts b ON b.summary_id=r.id AND b.source_revision=0
 JOIN summary_period_policy policy ON policy.summary_id=r.id AND policy.status='current'
 WHERE NOT EXISTS(SELECT 1 FROM daily_report_revisions d WHERE d.run_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=r.id)
 AND (${visibleSummary})
 ORDER BY r.created_at DESC,r.id DESC LIMIT 1
) latest WHERE latest.created_at > COALESCE((SELECT created_at FROM symptom_summary_runs WHERE id=?),'')
 AND (NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts) OR EXISTS(
 SELECT 1 FROM conversation_requests q JOIN conversation_completions c ON c.request_id=q.id
 JOIN conversation_artifact_sessions s ON s.id=q.session_id ${visibleSession}
 AND q.session_version=s.version AND q.status='completed' AND c.message_id=q.id
 AND NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=q.id)
 AND NOT EXISTS(SELECT 1 FROM conversation_artifacts a WHERE a.id=q.id)))
 AND NOT EXISTS(SELECT 1 FROM conversation_artifacts a WHERE CASE WHEN json_valid(a.result_json)
 THEN json_extract(a.result_json,'$.healthSummary.summaryId')=latest.id ELSE 0 END)
 AND NOT EXISTS(SELECT 1 FROM source_deletion_tombstones WHERE source_id='generated-artifact:generated_summary:'||latest.id)
 AND NOT EXISTS(SELECT 1 FROM agent_memory_removed_sources WHERE source_id='generated-artifact:generated_summary:'||latest.id)`;

/** Locate identity only. At a Glance shows the latest saved Summary whichever
 * model's conversation saved it (#3150); the session-scoped presentation
 * reader then reads that committed row as saved. `older` lists the next
 * newest, newest first, for when the reader cannot show the first (#3150).
 * Throws when the attached lease is no longer readable. */
export async function locateNewestOverviewSummary(
  tx: SqlExecutor,
  lease: Lease,
): Promise<
  | (Located & {
      readonly unlinked?: boolean;
      readonly older: readonly Located[];
    })
  | null
> {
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
  const newest = rows[0]!;
  const unlinked =
    newest.schema_ready === 2 &&
    (await tx.execute(orphan, [newest.summary_id ?? null])).rows.length > 0;
  if (!first && unlinked) throw new UnlinkedSummary();
  return first ? { ...first, older, ...(unlinked && { unlinked }) } : null;
}
