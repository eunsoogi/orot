import type { SqlDatabase } from '@orot/storage';

// What can change a shown report, read once after display:
// - its cited source records (conversationRecordGuards), whose deletion
//   closes it to new use but keeps its text, and saved periods
//   (conversationPeriodGuards);
// - a cited Summary run (conversation_summary_removed), reported by the
//   committing transaction as `details.summaryIds`;
// - a cited earlier answer (`generated_conversation`): it takes its
//   descendants along (conversation_parent_*) and goes by these same rules;
// - a cited research result (`generated_research`, `research-<id>`): it takes
//   its descendants along (research_artifact_*_descendants) and goes with
//   its origin conversation (research_session_removed). Deleting its own
//   source records only closes them all to new use (researchInputGuards).
// So every ancestor's sources and periods count as the report's own, and the
// conversations they belong to are watched for visibility changes.
const queries = {
  conversation: {
    sources:
      'SELECT record_kind, record_id FROM conversation_artifact_sources WHERE artifact_id = ?',
    periods:
      'SELECT topic, from_key, to_key FROM conversation_artifact_periods WHERE artifact_id = ?',
    session:
      'SELECT session_id AS session FROM conversation_artifacts WHERE id = ?',
  },
  research: {
    sources:
      'SELECT record_kind, record_id FROM research_artifact_sources WHERE artifact_id = ?',
    periods:
      'SELECT topic, from_key, to_key FROM research_artifact_periods WHERE artifact_id = ?',
    session:
      "SELECT json_extract(snapshot_json, '$.originSession') AS session FROM research_artifacts WHERE id = ?",
  },
} as const;
// Bound the walk; a larger graph counts as undecidable.
const maxNodes = 64;

type Node = Readonly<{ kind: keyof typeof queries; id: string | number }>;
export type ShownPeriod = Readonly<{
  topic: unknown;
  from: unknown;
  to: unknown;
}>;
export type ShownReportDependencies = {
  readonly cited: Set<string>;
  readonly citedByKind: Map<string, Set<string>>;
  /** The shown reports and every earlier answer they derive from. */
  readonly reports: Set<string>;
  readonly citedSummaries: Set<string>;
  readonly periods: ShownPeriod[];
  readonly sessions: Set<string>;
  /** Some dependency cannot be decided from a deletion event. */
  opaque: boolean;
};

/** Walk the shown artifacts and every report they derive from. */
export async function readShownReportDependencies(
  database: SqlDatabase,
  artifacts: readonly string[],
): Promise<ShownReportDependencies> {
  const found: ShownReportDependencies = {
    cited: new Set(),
    citedByKind: new Map(),
    reports: new Set(),
    citedSummaries: new Set(),
    periods: [],
    sessions: new Set(),
    opaque: false,
  };
  const queue: Node[] = [];
  const seen = new Set<string>();
  const visit = (node: Node) => {
    const key = `${node.kind}:${node.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(node);
  };
  for (const id of artifacts) visit({ kind: 'conversation', id });
  for (let index = 0; index < queue.length; index++) {
    if (index >= maxNodes) {
      found.opaque = true;
      break;
    }
    const { kind, id } = queue[index]!;
    if (kind === 'conversation') found.reports.add(String(id));
    const query = queries[kind];
    const [sources, windows, owner] = await Promise.all([
      database.execute(query.sources, [id]),
      database.execute(query.periods, [id]),
      database.execute(query.session, [id]),
    ]);
    for (const { session } of owner.rows)
      if (typeof session === 'string') found.sessions.add(session);
    for (const { record_kind: source, record_id: record } of sources.rows) {
      if (typeof record !== 'string') found.opaque = true;
      else if (source === 'generated_summary') found.citedSummaries.add(record);
      else if (source === 'generated_conversation')
        visit({ kind: 'conversation', id: record });
      else if (source === 'generated_research') {
        const match = /^research-([1-9]\d*)$/u.exec(record);
        if (match) visit({ kind: 'research', id: Number(match[1]) });
        else found.opaque = true;
      } else {
        found.cited.add(record);
        if (typeof source !== 'string') found.opaque = true;
        else {
          const typed = found.citedByKind.get(source) ?? new Set<string>();
          typed.add(record);
          found.citedByKind.set(source, typed);
        }
      }
    }
    for (const row of windows.rows)
      found.periods.push({
        topic: row.topic,
        from: row.from_key,
        to: row.to_key,
      });
  }
  return found;
}
