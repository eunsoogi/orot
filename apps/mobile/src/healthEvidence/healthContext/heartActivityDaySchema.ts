import { localQueryTimestampKeyExpression } from '@orot/storage';

/** Stored heart-rate overlap groups of one completed local date. The date's
 * marker in health_quantity_days owns them, exactly like the daily totals.
 * Only the sample count, minimum and maximum of each date, unit, sensor and
 * overlap context are kept. `reach` is the latest sample end and
 * `ingested_key` the newest sample ingestion of the group; the fill folds
 * both into the marker. The context assumes that the request admits at least
 * one workout. The reader applies the period-wide rules on top. */
export const heartActivityDayStatements = [
  `CREATE TABLE IF NOT EXISTS health_quantity_day_heart (
      date TEXT NOT NULL, unit, sensor, context TEXT NOT NULL,
      samples, minimum, maximum, reach TEXT, ingested_key TEXT
    )`,
  'CREATE INDEX IF NOT EXISTS health_quantity_day_heart_date ON health_quantity_day_heart (date)',
];

/** A workout changes the overlap of every heart sample it can touch, also on
 * neighboring dates: a sample that starts before midnight can end inside a
 * workout, and a workout can span several dates or arrive after its samples.
 * A marker's heart_reach is the latest end of its own samples, never before
 * its date's end, so every affected date satisfies from_key <= workout end
 * and heart_reach >= workout start. Both bounds are inclusive on purpose:
 * retiring an extra date only restores a raw read. A pending marker has no
 * reach yet and is retired as well. Rows that are not workouts produce no
 * candidate and never scan the markers. */
export function workoutInvalidation(row: 'NEW' | 'OLD', stale: boolean) {
  const source = stale ? 'r' : row;
  const start = localQueryTimestampKeyExpression(`${source}.effective_at`);
  const end = localQueryTimestampKeyExpression(
    `json_extract(${source}.payload_json, '$.endedAt')`,
  );
  const workout = `json_extract(${source}.payload_json, '$.concept') = 'workout_duration'`;
  const from = stale
    ? `FROM health_observations r WHERE ${row}.artifact_kind = 'health_observation' AND r.id = ${row}.artifact_id AND ${workout}`
    : `WHERE ${workout}`;
  return `DELETE FROM health_quantity_days WHERE date IN (
      SELECT d.date FROM (SELECT ${start} AS start_key, ${end} AS end_key ${from}) x
      CROSS JOIN health_quantity_days d
      WHERE d.from_key <= x.end_key AND (d.heart_reach IS NULL OR d.heart_reach >= x.start_key)
    );`;
}
