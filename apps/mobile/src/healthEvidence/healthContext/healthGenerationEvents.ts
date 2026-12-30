const tables = [
  'health_observations',
  'medication_definitions',
  'medication_assertions',
  'dose_events',
  'symptom_entries',
  // Daily reports admit confirmed appointments; their changes must fence saves.
  'appointments',
] as const;

type Event = 'INSERT' | 'UPDATE' | 'DELETE';
type GenerationEvent = {
  table: string;
  event: Event;
  guard: string;
  deletions: 0 | 1;
  sql: string;
};
/** The same exact stock trigger definitions are the mutation witness's
 * expected committed event stream; no duplicate policy or source scope. */
export const healthGenerationEvents: readonly GenerationEvent[] = [
  {
    table: 'legacy_symptom_deleted',
    event: 'INSERT',
    guard: '1',
    deletions: 1,
    sql: 'CREATE TRIGGER IF NOT EXISTS health_context_symptom_fenced AFTER INSERT ON legacy_symptom_deleted BEGIN UPDATE health_context_generation SET mutations = mutations + 1, deletions = deletions + 1 WHERE singleton = 1; END',
  },
  ...tables.flatMap(table =>
    (['INSERT', 'UPDATE', 'DELETE'] as const).map(event => {
      const deletions: 0 | 1 = event === 'DELETE' ? 1 : 0;
      return {
        table,
        event,
        guard: '1',
        deletions,
        sql: `CREATE TRIGGER IF NOT EXISTS health_context_${table}_${event.toLowerCase()}
        AFTER ${event} ON ${table} BEGIN
        UPDATE health_context_generation SET mutations = mutations + 1, deletions = deletions + ${event === 'DELETE' ? 1 : 0} WHERE singleton = 1;
        END`,
      };
    }),
  ),
  ...(['INSERT', 'UPDATE', 'DELETE'] as const).map(event => {
    const kinds =
      "('health_observation', 'medication_definition', 'medication_assertion', 'dose_event', 'symptom_entry')";
    const guard =
      event === 'INSERT'
        ? `NEW.artifact_kind IN ${kinds}`
        : event === 'DELETE'
          ? `OLD.artifact_kind IN ${kinds}`
          : `NEW.artifact_kind IN ${kinds} OR OLD.artifact_kind IN ${kinds}`;
    const deletions: 0 | 1 = event === 'DELETE' ? 0 : 1;
    return {
      table: 'transcript_artifact_staleness',
      event,
      guard,
      deletions,
      sql: `CREATE TRIGGER IF NOT EXISTS health_context_staleness_${event.toLowerCase()} AFTER ${event} ON transcript_artifact_staleness WHEN ${guard} BEGIN
      UPDATE health_context_generation SET mutations = mutations + 1, deletions = deletions + ${event === 'DELETE' ? 0 : 1} WHERE singleton = 1; END`,
    };
  }),
];
