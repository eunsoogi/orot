import type { SqlExecutor, SqlValue } from '@orot/storage';
import { savedMemorySources } from './savedMemorySources';
import { voiceCallLinks } from './voiceCallLineage';

/** A result in the line below: an answer or a part of a voice call by its ID,
 * a saved summary or research with its kind in front, and a result that a call
 * received by the ID of its delivery. A saved memory that a result cites is
 * part of the line too, because it rests on results of its own. */
export const summaryNode = 'generated_summary:';
export const researchNode = 'generated_research:';
export const memoryNode = 'reviewed_memory:';
const linked = `CASE e.record_kind WHEN 'generated_conversation' THEN e.record_id
        ELSE e.record_kind || ':' || e.record_id END`;
const kinds =
  "('generated_conversation', 'generated_summary', 'generated_research', 'reviewed_memory')";
export const memoryId = `substr(l.id, ${memoryNode.length + 1})`;
export const summaryId = `substr(l.id, ${summaryNode.length + 1})`;
export const researchKey = `CAST(substr(l.id, ${`${researchNode}research-`.length + 1}) AS INTEGER)`;

/** Each stored link from a result to one that it cites or was built on. The
 * links between answers are by far the most, so they stay on their own. */
const conversationParent = (source: string) =>
  `conversation_artifact_sources e
        ON e.artifact_id = ${source}.id AND e.record_kind = 'generated_conversation'`;
const links = (research: boolean, memories: boolean) => [
  {
    to: 'e.record_id',
    from: `line l CROSS JOIN ${conversationParent('l')}`,
  },
  {
    to: linked,
    from: `line l CROSS JOIN conversation_artifact_sources e
        ON e.artifact_id = l.id AND e.record_kind IN ('generated_summary', 'generated_research', 'reviewed_memory')`,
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
  ...(memories
    ? [
        {
          to: linked,
          from: `line l CROSS JOIN ${savedMemorySources} e
        ON l.id GLOB '${memoryNode}*' AND e.memory_id = ${memoryId} AND e.record_kind IN ${kinds}`,
        },
      ]
    : []),
  ...voiceCallLinks(linked, kinds),
];

/** A positive set-only shortcut. Every generated-conversation parent is
 * either already in the seed or walked by the original recursive arm.
 * The other link arms always run for every node, including the seed. */
const parentTargets = (name: string) => `${name}(id) AS NOT MATERIALIZED (
      SELECT min(record_id) FROM conversation_artifact_sources
      WHERE record_kind = 'generated_conversation'
      UNION ALL SELECT (SELECT min(record_id) FROM conversation_artifact_sources
        WHERE record_kind = 'generated_conversation' AND record_id > ${name}.id)
      FROM ${name} WHERE ${name}.id IS NOT NULL
    )`;

type Link = ReturnType<typeof links>[number];
const selectLinks = (arms: readonly Link[]) =>
  arms
    .map(({ to, from }) => `SELECT ${to} FROM ${from}`)
    .join('\n      UNION ');

function resultLine(
  roots: string,
  arms: readonly Link[],
  indexedParents: boolean,
) {
  if (!indexedParents)
    return `line(id) AS (
      ${roots}
      UNION ${selectLinks(arms)}
    )`;
  // The bounded edge count only selects the cheaper exact traversal. The
  // bit length approximates index seek cost; the first over-budget edge
  // is sufficient, and neither strategy limits or omits any graph nodes.
  // A complete reverse sample with no seed-source edge proves only the seed\n  // closed. New nodes reached through other arms still expand normally.\n  // Exact typed binary membership preserves distinct SQLite UNION identities.
  // Directly expanding up to 64 initial roots was cheaper in the dense
  // host probe; larger roots use the ordinary walk when the proof fails.
  return `closureRoots(id) AS MATERIALIZED (${roots}),
    rootSize(n) AS MATERIALIZED (SELECT count(*) FROM closureRoots),
    rootLog(v,k) AS (
      SELECT n,0 FROM rootSize UNION ALL SELECT v/2,k+1 FROM rootLog WHERE v>0
    ),
    seekBudget(n) AS MATERIALIZED (
      SELECT (SELECT n FROM rootSize)*((SELECT max(k) FROM rootLog)+2)
    ),
    dense(d) AS MATERIALIZED (
      SELECT count(*)>(SELECT n FROM seekBudget) FROM (
        SELECT 1 FROM closureRoots r CROSS JOIN ${conversationParent('r')}
        LIMIT (SELECT n+1 FROM seekBudget)
      )
    ),
    seedMode(enabled) AS MATERIALIZED (
      SELECT (SELECT d FROM dense) AND (SELECT n FROM rootSize)<=64
    ),
    seedDirect(id) AS MATERIALIZED (
      SELECT DISTINCT e.record_id FROM seedMode m CROSS JOIN closureRoots r
      CROSS JOIN ${conversationParent('r')} WHERE m.enabled
    ),
    seed(id) AS MATERIALIZED (
      SELECT id FROM closureRoots UNION SELECT id FROM seedDirect
    ),
    seedLog(n,v,k) AS (
      SELECT count(*),count(*),0 FROM seed
      UNION ALL SELECT n,v/2,k+1 FROM seedLog WHERE v>0
    ),
    reverseBudget(n) AS MATERIALIZED (
      SELECT n*(k+2) FROM seedLog WHERE v=0
    ),
    ${parentTargets('outsideTargets')},
    outsideSample(touchesSeed) AS MATERIALIZED (
      SELECT EXISTS (SELECT 1 FROM seed s WHERE e.artifact_id=s.id)
      FROM dense d CROSS JOIN outsideTargets t
      CROSS JOIN conversation_artifact_sources e
        ON e.record_kind='generated_conversation' AND e.record_id=t.id
      WHERE d.d AND t.id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM seed s WHERE typeof(s.id)=typeof(t.id) AND s.id COLLATE BINARY=t.id)
      LIMIT (SELECT n+1 FROM reverseBudget)
    ),
    seedSealed(complete) AS MATERIALIZED (
      SELECT (SELECT d FROM dense) AND count(*)<=(SELECT n FROM reverseBudget)
        AND coalesce(max(touchesSeed),0)=0 FROM outsideSample
    ),
    line(id) AS (
      SELECT id FROM seed
      UNION SELECT e.record_id FROM line l CROSS JOIN seedSealed p
        CROSS JOIN seedMode m CROSS JOIN ${conversationParent('l')}
        WHERE (NOT p.complete OR NOT EXISTS (SELECT 1 FROM seed s WHERE typeof(s.id)=typeof(l.id) AND s.id COLLATE BINARY=l.id))
        AND (NOT m.enabled OR NOT EXISTS (SELECT 1 FROM closureRoots r WHERE typeof(r.id)=typeof(l.id) AND r.id COLLATE BINARY=l.id))
      UNION ${selectLinks(arms.slice(1))}
    )`;
}

const list = (value: unknown) => JSON.parse(String(value)) as string[];

/** Reads the line of saved results and what they were built on. */
export async function savedResultLine(sql: SqlExecutor) {
  const { rows: tables } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE (type = 'table' AND name IN ('research_artifacts', 'research_artifact_invalid', '${savedMemorySources}'))
      OR (type = 'index' AND name = 'conversation_artifact_source_identity' AND tbl_name = 'conversation_artifact_sources'
        AND sql = 'CREATE INDEX conversation_artifact_source_identity ON conversation_artifact_sources (record_kind, record_id)')`,
  );
  const present = new Set(tables.map(row => row.name));
  // Without a research catalog, every cited research result is gone.
  const research =
    present.has('research_artifacts') &&
    present.has('research_artifact_invalid');
  const memories = present.has(savedMemorySources);
  const arms = links(research, memories);
  const indexedParents = present.has('conversation_artifact_source_identity');
  // A leading SELECT keeps each statement a read for the protected read epoch.
  const read = async (
    columns: readonly string[],
    query: string,
    values: SqlValue[],
  ) =>
    (
      await sql.execute(
        `SELECT ${columns.join(', ')} FROM (WITH RECURSIVE ${query})`,
        values,
      )
    ).rows[0]!;
  return {
    research,
    memories,
    /** The line from the results that `roots` selects, and for each named
     * condition on the row `l` the results in the line that meet it. These
     * lists are membership sets, not a display or temporal ordering. */
    async check<K extends string>(
      roots: string,
      bindings: SqlValue[],
      conditions: Readonly<Record<K, string>>,
    ) {
      const names = Object.keys(conditions) as K[];
      const row = await read(
        ['line', ...names],
        `${resultLine(roots, arms, indexedParents)}, checked AS MATERIALIZED (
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
        ['ids'],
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
        ['ids'],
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
