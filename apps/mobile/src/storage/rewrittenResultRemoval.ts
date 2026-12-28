import { completeSummaries } from './summaryDeletionPolicy';

type SavedResult = 'generated_summary' | 'generated_conversation';

/** The saved results of one kind that official questions were built on, among
 * `parents`, an SQL expression or subquery. */
export const sourceRows = (
  kind: SavedResult | 'generated_research',
  parents: string,
) => `
  SELECT json_extract(source.value, '$.kind') AS source_kind,
         json_extract(source.value, '$.id') AS source_id
  FROM visit_questions question,
       json_each(question.payload_json, '$.generatedArtifactSources') source
  WHERE json_extract(source.value, '$.kind') = '${kind}'
    AND json_extract(source.value, '$.id') IN (${parents})`;

/** Trigger statements: remove the summaries in `select`, which rest on a
 * rewritten result. The questions built on them stay as they were saved, for
 * display only, and the memory saved from them goes out of use. */
export const removeSummaries = (select: string) => {
  const removed = completeSummaries(select);
  return `INSERT INTO agent_memory_removed_sources (source_id)
      SELECT DISTINCT 'generated-artifact:' || source_kind || ':' || source_id
      FROM (${sourceRows('generated_summary', removed)}) WHERE true
      ON CONFLICT (source_id) DO NOTHING;
    DELETE FROM symptom_summary_runs WHERE id IN (${removed});`;
};
