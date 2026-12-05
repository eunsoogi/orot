import type { VisitQuestion } from '@orot/domain';
import type { RecordRepository, SqlExecutor } from '@orot/storage';
import {
  researchAccessWithdrawn,
  savedReportAccessWithdrawn,
} from '../../storage/savedReportDisplayAccess';

type Sources = NonNullable<VisitQuestion['generatedArtifactSources']>;

const conversationTables = [
  'conversation_artifacts',
  'conversation_artifact_sessions',
  'conversation_artifact_generation',
  'conversation_deleted_artifacts',
  'conversation_artifact_removed_sessions',
  'conversation_invalid_parents',
];

/** Access, not validation: whether a previous AI result the saved questions
 * rest on is hidden or removed, and which conversations they rest on. Reads
 * only stored visibility and removal metadata, never a result body, revision
 * or catalog. A removed summary removes its questions when it is deleted. */
export async function readSavedGeneratedAccess(
  records: RecordRepository,
  sources: Sources,
): Promise<{ withdrawn: boolean; sessions: string[] }> {
  const ids = (kind: Sources[number]['kind']) => [
    ...new Set(sources.filter(s => s.kind === kind).map(s => s.id)),
  ];
  const conversations = ids('generated_conversation');
  const research = ids('generated_research');
  if (!conversations.length && !research.length)
    return { withdrawn: false, sessions: [] };
  return records.transaction(async (_writer, tx) => {
    if (!tx) return { withdrawn: false, sessions: [] };
    const sessions: string[] = [];
    if (conversations.length) {
      const visible = await visibleConversationSessions(tx, conversations);
      if (!visible) return { withdrawn: true, sessions };
      sessions.push(...visible);
      for (const id of conversations)
        if (await savedReportAccessWithdrawn(tx, id))
          return { withdrawn: true, sessions };
    }
    if (research.length) {
      // Without any conversation, a research result must have no origin.
      const withdrawn = (await hasTables(tx, conversationTables))
        ? await researchAccessWithdrawn(tx, research)
        : await orphanResearchWithdrawn(tx, research);
      if (withdrawn) return { withdrawn: true, sessions };
      if (!(await hasTables(tx, ['research_artifacts'])))
        return { withdrawn: true, sessions };
      const { rows } = await tx.execute(
        `SELECT json_extract(r.snapshot_json, '$.originSession') AS session
         FROM research_artifacts r JOIN json_each(?) w ON 'research-' || r.id = w.value`,
        [JSON.stringify(research)],
      );
      for (const row of rows)
        if (typeof row.session === 'string') sessions.push(row.session);
    }
    return { withdrawn: false, sessions: [...new Set(sessions)] };
  });
}

/** The sessions of these conversation results, or null when any of them is
 * missing, deleted, invalid, or in a hidden or removed conversation. */
async function visibleConversationSessions(
  tx: SqlExecutor,
  ids: readonly string[],
) {
  if (!(await hasTables(tx, conversationTables))) return null;
  const { rows } = await tx.execute(
    `SELECT a.id, s.id AS session FROM conversation_artifacts a
     JOIN json_each(?) w ON w.value = a.id
     JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
     JOIN conversation_artifact_generation g
       ON g.singleton = 1 AND g.generation = s.generation
     WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = a.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id = a.id)`,
    [JSON.stringify(ids)],
  );
  if (rows.length !== ids.length) return null;
  return rows.flatMap(row =>
    typeof row.session === 'string' ? [row.session] : [],
  );
}

async function hasTables(tx: SqlExecutor, names: readonly string[]) {
  const { rows } = await tx.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table'
     AND name IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(names)],
  );
  return rows.length === names.length;
}

/** Research access when no conversation table exists: each result must be
 * present, valid and without an origin conversation. */
async function orphanResearchWithdrawn(
  tx: SqlExecutor,
  research: readonly string[],
) {
  if (
    !(await hasTables(tx, ['research_artifacts', 'research_artifact_invalid']))
  )
    return true;
  const { rows } = await tx.execute(
    `SELECT 1 FROM json_each(?) w
     LEFT JOIN research_artifacts r ON 'research-' || r.id = w.value
     WHERE r.id IS NULL
       OR EXISTS (SELECT 1 FROM research_artifact_invalid i WHERE i.id = r.id)
       OR json_extract(r.snapshot_json, '$.originSession') IS NOT NULL
     LIMIT 1`,
    [JSON.stringify(research)],
  );
  return rows.length > 0;
}
