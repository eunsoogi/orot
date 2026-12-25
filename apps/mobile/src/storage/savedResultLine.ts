import type { SqlExecutor, SqlValue } from '@orot/storage';
import { researchTablesAvailable } from './savedReportDisplayAccess';
import { voiceCallLinks } from './voiceCallLineage';

/** A result in the line below: an answer or a part of a voice call by its ID,
 * a saved summary or research with its kind in front, and a result that a call
 * received by the ID of its delivery. */
export const summaryNode = 'generated_summary:';
export const researchNode = 'generated_research:';
const linked = `CASE e.record_kind WHEN 'generated_conversation' THEN e.record_id
        ELSE e.record_kind || ':' || e.record_id END`;
const kinds =
  "('generated_conversation', 'generated_summary', 'generated_research')";
export const summaryId = `substr(l.id, ${summaryNode.length + 1})`;
export const researchKey = `CAST(substr(l.id, ${`${researchNode}research-`.length + 1}) AS INTEGER)`;

/** Each stored link from a result to one that it cites or was built on. The
 * links between answers are by far the most, so they stay on their own. */
const links = (research: boolean) => [
  {
    to: 'e.record_id',
    from: `line l CROSS JOIN conversation_artifact_sources e
        ON e.artifact_id = l.id AND e.record_kind = 'generated_conversation'`,
  },
  {
    to: linked,
    from: `line l CROSS JOIN conversation_artifact_sources e
        ON e.artifact_id = l.id AND e.record_kind IN ('generated_summary', 'generated_research')`,
  },
  {
    to: linked,
    from: `line l CROSS JOIN symptom_summary_sources e
        ON l.id GLOB '${summaryNode}*' AND e.summary_id = ${summaryId} AND e.record_kind IN ${kinds}`,
  },
  ...(research
    ? [
        {
          to: linked,
          from: `line l CROSS JOIN research_artifact_sources e
        ON l.id GLOB '${researchNode}*' AND e.artifact_id = ${researchKey} AND e.record_kind IN ${kinds}`,
        },
      ]
    : []),
  ...voiceCallLinks(linked, kinds),
];

const list = (value: unknown) => JSON.parse(String(value)) as string[];

/** Reads the line of saved results and what they were built on. */
export async function savedResultLine(sql: SqlExecutor) {
  // Without a research catalog, every cited research result is gone.
  const research = await researchTablesAvailable(sql);
  const arms = links(research);
  // A leading SELECT keeps each statement a read for the protected read epoch.
  const read = async (query: string, values: SqlValue[]) =>
    (await sql.execute(`SELECT * FROM (WITH RECURSIVE ${query})`, values))
      .rows[0]!;
  return {
    research,
    /** The line from the results that `roots` selects, and for each named
     * condition on the row `l` the results in the line that meet it. */
    async check<K extends string>(
      roots: string,
      bindings: SqlValue[],
      conditions: Readonly<Record<K, string>>,
    ) {
      const names = Object.keys(conditions) as K[];
      const row = await read(
        `line(id) AS (
      ${roots}
      UNION ${arms.map(({ to, from }) => `SELECT ${to} FROM ${from}`).join('\n      UNION ')}
    ), checked AS MATERIALIZED (
      SELECT l.id, ${names.map(name => `(${conditions[name]}) AS ${name}`).join(', ')}
      FROM line l LEFT JOIN conversation_artifacts a ON a.id = l.id
      LEFT JOIN conversation_artifact_sessions s ON s.id = a.session_id
      LEFT JOIN symptom_summary_runs r ON r.id = ${summaryId}
    ) SELECT json_group_array(id) AS line,
      ${names.map(name => `json_group_array(id) FILTER (WHERE ${name}) AS ${name}`).join(',\n      ')} FROM checked`,
        bindings,
      );
      const found = {} as Record<K, string[]>;
      for (const name of names) found[name] = list(row[name]);
      return { line: list(row.line), found };
    },
    /** The results of `line` that name one of `parents` directly. */
    async naming(line: readonly string[], parents: readonly string[]) {
      const { ids } = await read(
        `line(id) AS MATERIALIZED (SELECT value FROM json_each(?1)),
    shut(id) AS MATERIALIZED (SELECT value FROM json_each(?2))
    SELECT json_group_array(id) AS ids FROM (
      ${arms.map(({ to, from }) => `SELECT l.id FROM ${from} WHERE ${to} IN (SELECT id FROM shut)`).join('\n      UNION ')})`,
        [JSON.stringify(line), JSON.stringify(parents)],
      );
      return list(ids);
    },
    /** `parents`, and the results of `line` built on them at any distance. */
    async builtOn(line: readonly string[], parents: readonly string[]) {
      const { ids } = await read(
        `line(id) AS MATERIALIZED (SELECT value FROM json_each(?1)),
      built(id, parent) AS MATERIALIZED (
        ${arms.map(({ to, from }) => `SELECT l.id, ${to} FROM ${from}`).join('\n        UNION ALL ')}
      ), reached(id) AS (
        SELECT value FROM json_each(?2)
        UNION SELECT b.id FROM reached c JOIN built b ON b.parent = c.id
      ) SELECT json_group_array(id) AS ids FROM reached`,
        [JSON.stringify(line), JSON.stringify(parents)],
      );
      return list(ids);
    },
  };
}
