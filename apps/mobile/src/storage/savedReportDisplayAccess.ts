import type { SqlExecutor } from '@orot/storage';
import { suppressExplicitlyRemovedHistory } from './conversationHistoryDisplayAncestorFence';

/** Access, not validation. A saved report stays out of view while a
 * conversation or saved research result it was built on is hidden, removed
 * or explicitly deleted, and returns when a Hide is undone. Only durable
 * removal metadata and session visibility are read: no source body, revision,
 * snapshot or period aggregate is checked on display. `forNewUse` is the
 * stricter rule for a saved report that a new question would use. */
export async function savedReportAccessWithdrawn(
  tx: SqlExecutor,
  artifactId: string,
  forNewUse = false,
) {
  if (
    (await suppressExplicitlyRemovedHistory(tx, [artifactId], forNewUse)).length
  )
    return true;
  const ancestry = `WITH RECURSIVE ownership(artifact_id) AS (
      SELECT ?
      UNION
      SELECT e.record_id FROM ownership p JOIN conversation_artifact_sources e
        ON e.artifact_id = p.artifact_id AND e.record_kind = 'generated_conversation'
    )`;
  const research = (
    await tx.execute(
      // A leading SELECT keeps this a read for the protected read epoch.
      `SELECT * FROM (${ancestry} SELECT DISTINCT e.record_id AS id FROM ownership p
       JOIN conversation_artifact_sources e
         ON e.artifact_id = p.artifact_id AND e.record_kind = 'generated_research')`,
      [artifactId],
    )
  ).rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : []));
  return researchAccessWithdrawn(tx, research);
}

/** Check the same durable fence for new use in batches, without loading report bodies. */
export async function savedReportAccessWithdrawnBatch(
  tx: SqlExecutor,
  artifactIds: readonly string[],
) {
  const removed = new Set(
    await suppressExplicitlyRemovedHistory(tx, artifactIds, true),
  );
  const remaining = artifactIds.filter(id => !removed.has(id));
  if (!remaining.length) return removed;
  const ancestry = `WITH RECURSIVE ownership(root, artifact_id) AS (
      SELECT value, value FROM json_each(?)
      UNION
      SELECT p.root, e.record_id FROM ownership p JOIN conversation_artifact_sources e
        ON e.artifact_id = p.artifact_id AND e.record_kind = 'generated_conversation'
    ), research(root, id) AS (
      SELECT DISTINCT p.root, e.record_id FROM ownership p
      JOIN conversation_artifact_sources e
        ON e.artifact_id = p.artifact_id AND e.record_kind = 'generated_research'
      WHERE typeof(e.record_id)='text'
    )`;
  const tables = await researchTablesAvailable(tx);
  const { rows } = await tx.execute(
    `SELECT * FROM (${ancestry} SELECT DISTINCT w.root AS root FROM research w
       ${
         tables
           ? `LEFT JOIN research_artifacts r ON 'research-' || r.id = w.id
       WHERE ${researchInvalid}`
           : ''
       })`,
    [JSON.stringify(remaining)],
  );
  for (const row of rows)
    if (typeof row.root === 'string') removed.add(row.root);
  return removed;
}

/** Whether any of these saved research results is removed, invalid, or
 * belongs to a conversation that is hidden or removed. Metadata only. */
export async function researchAccessWithdrawn(
  tx: SqlExecutor,
  research: readonly string[],
) {
  if (!research.length) return false;
  if (!(await researchTablesAvailable(tx))) return true;
  const { rows } = await tx.execute(
    `SELECT 1 FROM json_each(?) w
     LEFT JOIN research_artifacts r ON 'research-' || r.id = w.value
     WHERE ${researchInvalid}
     LIMIT 1`,
    [JSON.stringify(research)],
  );
  return rows.length > 0;
}

async function researchTablesAvailable(tx: SqlExecutor) {
  return (
    (
      await tx.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('research_artifacts', 'research_artifact_invalid')",
      )
    ).rows.length === 2
  );
}

// Research results retain their origin conversation's visibility.
const researchInvalid = `r.id IS NULL
       OR EXISTS (SELECT 1 FROM research_artifact_invalid i WHERE i.id = r.id)
       OR (json_extract(r.snapshot_json, '$.originSession') IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM conversation_artifact_sessions s
           JOIN conversation_artifact_generation g
             ON g.singleton = 1 AND s.generation = g.generation
           WHERE s.id = json_extract(r.snapshot_json, '$.originSession')
             AND s.hidden = 0
             AND NOT EXISTS (
               SELECT 1 FROM conversation_artifact_removed_sessions x
               WHERE x.id = s.id
             )
         ))`;
