import type { SqlExecutor } from '@orot/storage';

/** An empty table means no saved choice, exactly like a missing one. */
export async function setupAssistantAppearance(sql: SqlExecutor) {
  await sql.execute(
    'CREATE TABLE IF NOT EXISTS assistant_appearance (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), value TEXT NOT NULL)',
  );
}
