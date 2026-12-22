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

/** Trigger statements: remove the official questions built on the results in
 * `parents`, and the saved answers to them. */
export const removeQuestions = (kind: SavedResult, parents: string) => `
    DELETE FROM visit_question_records WHERE EXISTS (
      SELECT 1 FROM json_each(visit_question_records.payload_json, '$.questionSources') snapshot,
        json_each(snapshot.value, '$.generatedArtifactSources') source
      WHERE json_extract(source.value, '$.kind') = '${kind}'
        AND json_extract(source.value, '$.id') IN (${parents}));
    DELETE FROM visit_questions WHERE EXISTS (
      SELECT 1 FROM json_each(visit_questions.payload_json, '$.generatedArtifactSources') source
      WHERE json_extract(source.value, '$.kind') = '${kind}'
        AND json_extract(source.value, '$.id') IN (${parents}));`;

/** Trigger statements: remove the summaries in `select`, which rest on a
 * rewritten result, with the questions built on them. A deletion alone would
 * leave those questions, so they go first, after the memory saved from them. */
export const removeSummaries = (select: string) => {
  const removed = completeSummaries(select);
  return `INSERT INTO agent_memory_removed_sources (source_id)
      SELECT DISTINCT 'generated-artifact:' || source_kind || ':' || source_id
      FROM (${sourceRows('generated_summary', removed)}) WHERE true
      ON CONFLICT (source_id) DO NOTHING;
    ${removeQuestions('generated_summary', removed)}
    DELETE FROM symptom_summary_runs WHERE id IN (${removed});`;
};
