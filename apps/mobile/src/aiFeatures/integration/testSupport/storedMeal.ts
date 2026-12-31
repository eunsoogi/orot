import type { SqlDatabase } from '@orot/storage';

/** The stored row of a meal that a daily report names on 2035-01-01. */
export const storedMeal = (database: SqlDatabase, id: string) =>
  database.execute(
    "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES (?1, ?2, '2035-01-01', ?2, '{}')",
    [id, '2035-01-01T08:00:00.000Z'],
  );
