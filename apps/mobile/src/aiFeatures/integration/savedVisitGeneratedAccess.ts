import type { VisitQuestion } from '@orot/domain';
import type { RecordRepository, SqlExecutor } from '@orot/storage';
import { researchDisplayWithdrawn } from '../../storage/savedReportDisplayAccess';

type Sources = NonNullable<VisitQuestion['generatedArtifactSources']>;

/** Access, not validation: whether research that the saved questions rest on
 * was rewritten under its own ID, and which conversations they rest on. Reads
 * only stored metadata, never a result body, revision or catalog. A previous AI
 * result that was hidden or deleted leaves the questions as they were saved. */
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
    if (research.length && (await researchDisplayWithdrawn(tx, research, true)))
      return { withdrawn: true, sessions };
    for (const [table, session, id, wanted] of [
      ['conversation_artifacts', 'saved.session_id', 'saved.id', conversations],
      [
        'research_artifacts',
        "json_extract(saved.snapshot_json, '$.originSession')",
        "'research-' || saved.id",
        research,
      ],
    ] as const) {
      if (!wanted.length || !(await hasTable(tx, table))) continue;
      const { rows } = await tx.execute(
        `SELECT ${session} AS session FROM ${table} saved JOIN json_each(?) w ON ${id} = w.value`,
        [JSON.stringify(wanted)],
      );
      for (const row of rows)
        if (typeof row.session === 'string') sessions.push(row.session);
    }
    return { withdrawn: false, sessions: [...new Set(sessions)] };
  });
}

async function hasTable(tx: SqlExecutor, name: string) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [name],
  );
  return rows.length > 0;
}
