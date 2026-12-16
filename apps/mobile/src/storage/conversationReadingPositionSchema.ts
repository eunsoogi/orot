import type { SqlExecutor } from '@orot/storage';

export const conversationReadingPositionTable =
  'conversation_reading_positions';
const positionTableSql = `CREATE TABLE IF NOT EXISTS conversation_reading_positions (
        session_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, generation INTEGER NOT NULL,
        turn_id TEXT NOT NULL, role TEXT NOT NULL, offset REAL NOT NULL, bottom INTEGER NOT NULL)`;
const positionTriggers = [
  {
    name: 'conversation_reading_clear',
    table: 'conversation_artifact_generation',
    sql: `CREATE TRIGGER IF NOT EXISTS conversation_reading_clear AFTER UPDATE OF generation ON conversation_artifact_generation
        BEGIN DELETE FROM conversation_reading_positions; END`,
  },
  ...['DELETE', 'UPDATE'].map(event => ({
    name: `conversation_reading_session_${event.toLowerCase()}`,
    table: 'conversation_artifact_sessions',
    sql: `CREATE TRIGGER IF NOT EXISTS conversation_reading_session_${event.toLowerCase()} AFTER ${event} ON conversation_artifact_sessions
          BEGIN DELETE FROM conversation_reading_positions WHERE session_id = OLD.id; END`,
  })),
  // Drop the anchor conservatively when any retained representation is removed.
  ...[
    ['conversation_artifacts', 'id'],
    ['conversation_tool_events', 'message_id'],
    ['conversation_requests', 'id'],
  ].map(([table, id]) => ({
    name: `conversation_reading_${table}_removed`,
    table,
    sql: `CREATE TRIGGER IF NOT EXISTS conversation_reading_${table}_removed AFTER DELETE ON ${table}
          BEGIN DELETE FROM conversation_reading_positions WHERE session_id = OLD.session_id AND turn_id = OLD.${id}; END`,
  })),
];

const stored = (sql: string) =>
  sql.replace(/^(CREATE (?:TABLE|TRIGGER)) IF NOT EXISTS /u, '$1 ');

/** A reading-position bootstrap may advance the main schema cookie without
 * modifying any archived answer or existing catalog object. Match actual SQL. */
export const readingPositionCatalogDefinitions = new Map([
  [
    conversationReadingPositionTable,
    {
      type: 'table',
      table: conversationReadingPositionTable,
      sql: stored(positionTableSql),
    },
  ],
  ...positionTriggers.map(
    ({ name, table, sql }) =>
      [
        name,
        {
          type: 'trigger',
          table,
          sql: stored(sql),
        },
      ] as const,
  ),
]);

export async function setupConversationReadingPositionSchema(tx: SqlExecutor) {
  await tx.execute(positionTableSql);
  for (const { sql } of positionTriggers) await tx.execute(sql);
}
