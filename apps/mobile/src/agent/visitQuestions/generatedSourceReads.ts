import type { VisitQuestion } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { summaryPeriodPolicies } from '../../storage/legacySummaryPeriodQuarantine';
import { researchArtifactReader } from '../../storage/researchArtifactCodec';
import { rowsByKey, wantedKeys } from '../../storage/rowsByKey';
import { reportSourceEdited } from '../../storage/savedReportSourceEdits';

type Source = NonNullable<VisitQuestion['generatedArtifactSources']>[number];

/** A conversation that is hidden or wiped is gone for the person as well. */
const kept = `FROM conversation_artifacts a
       JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE a.id IN (${wantedKeys})
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)`;

/** What the check of generated parents reads, with one statement per kind of
 * row for all `sources`. They stay valid only inside the transaction `sql`. */
export function generatedSourceReads(
  sql: SqlExecutor,
  sources: readonly Pick<Source, 'kind' | 'id'>[],
) {
  const ids = (kind: Source['kind']) =>
    sources.flatMap(source => (source.kind === kind ? [source.id] : []));
  const conversations = ids('generated_conversation');
  const summaries = ids('generated_summary');
  return {
    research: researchArtifactReader(sql, ids('generated_research')),
    summary: rowsByKey(
      sql,
      summaries,
      `SELECT r.id AS key, r.result_json, EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id) AS invalid
       FROM symptom_summary_runs r WHERE r.id IN (${wantedKeys})`,
    ),
    summaryPolicy: summaryPeriodPolicies(sql, summaries),
    conversation: rowsByKey(
      sql,
      conversations,
      `SELECT a.id AS key, a.result_json, a.id, a.session_id, a.created_at ${kept}
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = a.id)
       AND NOT ${reportSourceEdited('generated_conversation', 'a.id', true)}`,
    ),
    keptConversation: rowsByKey(
      sql,
      conversations,
      `SELECT a.id AS key ${kept}`,
    ),
  };
}

export type GeneratedSourceReads = ReturnType<typeof generatedSourceReads>;
