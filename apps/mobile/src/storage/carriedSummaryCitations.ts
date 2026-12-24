export const CARRIED_SUMMARY_SOURCES_TABLE = 'carried_summary_sources';
const sources = CARRIED_SUMMARY_SOURCES_TABLE;

/** SQL condition: the Daily version `id` was replaced by a newer one, and its
 * day was not deleted. Making a day again does not close what was read before. */
export const replacedDailyVersion = (id: string) =>
  `EXISTS (SELECT 1 FROM daily_report_revisions replaced
    JOIN daily_report_heads head ON head.identity_key = replaced.identity_key
    WHERE replaced.run_id = ${id} AND head.deleted = 0 AND head.active_run_id IS NOT replaced.run_id)`;

/** SQL condition: the answer `id` was built, directly or through other answers,
 * on a Daily version that was made again. That alone closes it to new use, but
 * does not remove the summary. An edited record that the answer itself cites is
 * recorded as a withdrawn source as well. */
export const builtOnReplacedDaily = (id: string) =>
  `EXISTS (WITH RECURSIVE basis(kind, id) AS (SELECT 'generated_conversation', ${id}
      UNION SELECT s.record_kind, s.record_id FROM conversation_artifact_sources s
        JOIN basis ON basis.kind = 'generated_conversation' AND s.artifact_id = basis.id
        WHERE s.record_kind IN ('generated_conversation', 'generated_summary'))
    SELECT 1 FROM basis WHERE basis.kind = 'generated_summary' AND ${replacedDailyVersion('basis.id')})`;

/** SQL condition: a Daily version or a turn that the stored summary was written
 * from cites the record in `cited`, a condition on citation columns. A replaced
 * Daily version counts like the current one, and so does a turn that was built
 * on any of them. */
export const usedSourceCites = (cited: string) =>
  `EXISTS (SELECT 1 FROM ${sources} c WHERE c.pending = 0 AND c.kind IN ('daily', 'turn'))
    AND EXISTS (WITH RECURSIVE citing(kind, id) AS (
      SELECT 'generated_summary', summary_id FROM symptom_summary_sources WHERE ${cited}
      UNION SELECT 'generated_conversation', artifact_id FROM conversation_artifact_sources
        WHERE ${cited} AND ${builtOnReplacedDaily('artifact_id')}
      UNION SELECT 'generated_summary', s.summary_id FROM symptom_summary_sources s
        JOIN citing ON s.record_kind = citing.kind AND s.record_id = citing.id
      UNION SELECT 'generated_conversation', s.artifact_id FROM conversation_artifact_sources s
        JOIN citing ON s.record_kind = citing.kind AND s.record_id = citing.id)
    SELECT 1 FROM citing JOIN ${sources} c ON c.pending = 0 AND c.id = citing.id
      AND c.kind = CASE citing.kind WHEN 'generated_summary' THEN 'daily' ELSE 'turn' END)`;
