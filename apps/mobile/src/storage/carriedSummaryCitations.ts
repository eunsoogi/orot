export const CARRIED_SUMMARY_SOURCES_TABLE = 'carried_summary_sources';
const sources = CARRIED_SUMMARY_SOURCES_TABLE;

/** SQL condition: the Daily version `id` was replaced by a newer one, and its
 * day was not deleted. Making a day again does not close what was read before. */
export const replacedDailyVersion = (id: string) =>
  `EXISTS (SELECT 1 FROM daily_report_revisions replaced
    JOIN daily_report_heads head ON head.identity_key = replaced.identity_key
    WHERE replaced.run_id = ${id} AND head.deleted = 0 AND head.active_run_id IS NOT replaced.run_id)`;

/** SQL condition: the saved result `kind`, `id` (SQL expressions) is a source
 * of the stored summary, or a source was built on it at any distance. These are
 * listed as `basis` rows when the summary is stored, so a trigger needs no walk
 * to know whether a change concerns the summary. */
export const inSummaryBasis = (kind: string, id: string) =>
  `EXISTS (SELECT 1 FROM ${sources} b WHERE b.kind = 'basis' AND b.id = ${kind} || ':' || ${id})`;

/** The kind of a `basis` row for a voice call, by its call-end marker. */
export const callInBasis = 'voice_call';

/** The stored citations of each kind of saved result. `id` names the result of
 * the citation `s`, and `of` finds the citations of the result `base.id`. */
const citations = (research: boolean) => [
  {
    kind: "'generated_summary'",
    table: 'symptom_summary_sources',
    id: 's.summary_id',
    of: 's.summary_id = base.id',
  },
  {
    kind: "'generated_conversation'",
    table: 'conversation_artifact_sources',
    id: 's.artifact_id',
    of: 's.artifact_id = base.id',
  },
  ...(research
    ? [
        {
          kind: "'generated_research'",
          table: 'research_artifact_sources',
          // Citations name a research row by this prefix and its integer ID.
          id: "'research-' || s.artifact_id",
          of: "s.artifact_id = CAST(substr(base.id, length('research-') + 1) AS INTEGER)",
        },
      ]
    : []),
];

/** SQL condition: the saved result `kind`, `id` is a Daily version that was
 * made again, or was built on one at any distance. The receipt that it got for
 * that does not remove the summary. */
export const builtOnReplacedDaily = (
  kind: string,
  id: string,
  research: boolean,
) =>
  `EXISTS (WITH RECURSIVE base(kind, id) AS (SELECT ${kind}, ${id}
      ${citations(research)
        .map(
          from => `UNION SELECT s.record_kind, s.record_id FROM base CROSS JOIN ${from.table} s
        ON base.kind = ${from.kind} AND ${from.of}
        WHERE s.record_kind IN ('generated_conversation', 'generated_summary', 'generated_research')`,
        )
        .join('\n      ')})
    SELECT 1 FROM base WHERE base.kind = 'generated_summary' AND ${replacedDailyVersion('base.id')})`;

/** SQL condition: a saved result in the basis of the stored summary cites the
 * record in `cited`, a condition on citation columns. A summary counts always,
 * replaced or not. Another result counts here only when a replaced Daily
 * version closed it already; otherwise its own closing says what an edit does. */
export const usedSourceCites = (cited: string, research: boolean) =>
  `EXISTS (SELECT 1 FROM ${sources} WHERE kind = 'basis') AND (${citations(
    research,
  )
    .map(
      ({ kind, table, id }) => `EXISTS (SELECT 1 FROM ${table} s WHERE ${cited}
      AND ${inSummaryBasis(kind, id)}${
        kind === "'generated_summary'"
          ? ''
          : ` AND ${builtOnReplacedDaily(kind, id, research)}`
      })`,
    )
    .join('\n    OR ')})`;
