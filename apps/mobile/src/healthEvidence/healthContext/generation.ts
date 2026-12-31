import {
  ensureHealthContextCoveringIndexes,
  healthObservationTimeIndex,
} from './healthContextCoveringIndexes';
import { ensurePeriodRemovalIndexes } from '../../storage/periodRemovalIndexes';
import { ensureHealthQuantityDayTotals } from './quantityDaySchema';
import type { SqlExecutor } from '@orot/storage';
import { localQueryTimestampKeyExpression } from '@orot/storage';

import { healthGenerationEvents } from './healthGenerationEvents';

/** A single constant-size generation row fences deletion races and invalidates cached aggregates, without retaining deleted health data. */
export async function ensureHealthContextGeneration(
  executor: SqlExecutor,
): Promise<void> {
  await executor.execute(
    'CREATE TABLE IF NOT EXISTS health_context_generation (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), mutations INTEGER NOT NULL, deletions INTEGER NOT NULL)',
  );
  await executor.execute(
    'INSERT OR IGNORE INTO health_context_generation (singleton, mutations, deletions) VALUES (1, 0, 0)',
  );
  // A deletion intent hides the source before its row is removed, invalidating cached aggregates.
  await executor.execute(healthGenerationEvents[0]!.sql);
  // Concept and exact-instant bounds apply before period aggregation, independently of total imported history.
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_quantity_time ON health_observations (json_extract(payload_json, '$.concept'), ${localQueryTimestampKeyExpression('effective_at')})`,
  );
  // Generic measurement concepts cannot use the leading concept key of the older index.
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS ${healthObservationTimeIndex.definition}`,
  );
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_dose_time ON dose_events (${localQueryTimestampKeyExpression('effective_at')})`,
  );
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_symptom_time ON symptom_entries (${localQueryTimestampKeyExpression("coalesce(json_extract(payload_json, '$.startedAt'), effective_at)")})`,
  );
  // Activity selection is case-normalized, so its index must use the identical
  // expression; the raw-concept index cannot narrow lower(concept) IN lookups.
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_activity_time ON health_observations (lower(json_extract(payload_json, '$.concept')), ${localQueryTimestampKeyExpression('effective_at')})`,
  );
  // Availability asks for the first admitted row in each kind. These exact-time
  // indexes let its per-kind minimum stop before scanning an entire catalog.
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_assertion_time ON medication_assertions (${localQueryTimestampKeyExpression('effective_at')})`,
  );
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_registration_time ON medication_definitions (${localQueryTimestampKeyExpression('coalesce(effective_at, ingested_at)')})`,
  );
  await ensureHealthContextCoveringIndexes(executor);
  await ensurePeriodRemovalIndexes(executor);
  for (const event of healthGenerationEvents.slice(1))
    await executor.execute(event.sql);
  // Stored daily quantity totals live in the same protected database and are
  // removed together with any observation or staleness change around them.
  await ensureHealthQuantityDayTotals(executor);
}

export async function readHealthContextGeneration(executor: SqlExecutor) {
  const result = await executor.execute(
    'SELECT mutations, deletions FROM health_context_generation WHERE singleton = 1',
  );
  const row = result.rows[0];
  if (
    !row ||
    !['mutations', 'deletions'].every(
      key =>
        typeof row[key] === 'number' &&
        Number.isSafeInteger(row[key]) &&
        Number(row[key]) >= 0,
    )
  )
    throw new Error('Health context generation is unavailable.');
  return {
    mutationGeneration: row.mutations as number,
    deletionGeneration: row.deletions as number,
  };
}

export function sameGeneration(
  left: { mutationGeneration: number; deletionGeneration: number },
  right: { mutationGeneration: number; deletionGeneration: number },
) {
  return (
    left.mutationGeneration === right.mutationGeneration &&
    left.deletionGeneration === right.deletionGeneration
  );
}
