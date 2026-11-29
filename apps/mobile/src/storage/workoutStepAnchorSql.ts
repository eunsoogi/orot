import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  commonObservationFeatures,
  type CommonObservationFeature,
} from '../healthkit/commonObservations/types';
import { healthKitSampleChangesCheckpointKey } from '../healthkit/sampleChangesCheckpoint';

export type WorkoutReadMetadataWrite =
  | {
      kind: 'empty-common-observation-anchor';
      feature: CommonObservationFeature;
      previous: string | null;
      next: string;
      at: string;
    }
  | { kind: 'auto-sync-status'; status: 'complete' | 'retryable'; at: string };
type Advance = (
  write: WorkoutReadMetadataWrite,
  current: () => boolean,
) => Promise<boolean>;
const connections = new WeakMap<SqlDatabase, Advance>();

const table =
  'CREATE TABLE healthkit_sync_checkpoints (checkpoint_key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL)';

export function registerStepAnchorConnection(
  database: SqlDatabase,
  advance: Advance,
) {
  connections.set(database, advance);
}

export function aliasStepAnchorConnection(
  database: SqlDatabase,
  facade: SqlDatabase,
) {
  const advance = connections.get(database);
  if (advance) connections.set(facade, advance);
}

export function stepAnchorConnection(
  database: SqlDatabase,
): Advance | undefined {
  return connections.get(database);
}

// Exact positive proof on the same transaction. A restored/altered schema may
// not lend non-mutating-child authority to an otherwise fixed UPSERT.
export async function proveStepAnchorTable(executor: SqlExecutor) {
  const result = await executor.execute(
    `SELECT sql FROM main.sqlite_schema
       WHERE type = 'table' AND name = 'healthkit_sync_checkpoints'
       AND NOT EXISTS (SELECT 1 FROM main.sqlite_schema WHERE type = 'trigger' AND lower(tbl_name) = 'healthkit_sync_checkpoints')
       AND NOT EXISTS (SELECT 1 FROM sqlite_temp_schema WHERE type = 'trigger' AND lower(tbl_name) = 'healthkit_sync_checkpoints')
       AND NOT EXISTS (
         SELECT 1 FROM main.sqlite_schema AS t, pragma_foreign_key_list(t.name, 'main') AS fk
         WHERE t.type = 'table' AND lower(fk."table") = 'healthkit_sync_checkpoints'
       )`,
  );
  return result.rows.length === 1 && result.rows[0]?.sql === table;
}

/** Only the fixed cursor and Settings bookkeeping rows are eligible; workout rows
 * and all generic SQL stay on the ordinary fail-closed mutation epoch. */
export async function writeExactWorkoutReadMetadata(
  executor: SqlExecutor,
  write: WorkoutReadMetadataWrite,
) {
  const result =
    write.kind === 'auto-sync-status'
      ? await executor.execute(
          `INSERT INTO main.healthkit_sync_checkpoints (checkpoint_key, value, updated_at)
       VALUES ('healthkit:auto-sync:last-status', ?, ?)
       ON CONFLICT(checkpoint_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       RETURNING 1 AS advanced`,
          [write.status, write.at],
        )
      : await advanceCursor(executor, write);
  if (result.rows.length === 0 && write.kind !== 'auto-sync-status')
    return false;
  if (result.rows.length !== 1 || result.rows[0]?.advanced !== 1)
    throw new Error('HealthKit metadata write receipt invalid.');
  return true;
}

function advanceCursor(
  executor: SqlExecutor,
  write: Extract<WorkoutReadMetadataWrite, { previous: string | null }>,
) {
  const { feature, previous, next, at } = write;
  assertExactWorkoutMetadataAnchor(write);
  const key = healthKitSampleChangesCheckpointKey(feature, feature);
  return executor.execute(
    `INSERT INTO main.healthkit_sync_checkpoints (checkpoint_key, value, updated_at)
     SELECT ?, ?, ?
     WHERE (? IS NULL OR EXISTS (
       SELECT 1 FROM main.healthkit_sync_checkpoints WHERE checkpoint_key = ? AND value = ?
     ))
     ON CONFLICT(checkpoint_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE healthkit_sync_checkpoints.value = ?
     RETURNING 1 AS advanced`,
    [key, next, at, previous, key, previous, previous],
  );
}

/** Malformed requests never enter even the scoped same-connection transaction. */
export function assertExactWorkoutMetadataAnchor(
  write: Extract<WorkoutReadMetadataWrite, { previous: string | null }>,
) {
  const { feature, previous, next, at } = write;
  if (
    !commonObservationFeatures.includes(feature) ||
    (previous !== null && (typeof previous !== 'string' || !previous)) ||
    typeof next !== 'string' ||
    !next ||
    next === previous ||
    typeof at !== 'string' ||
    !Number.isFinite(Date.parse(at))
  )
    throw new Error('HealthKit anchor metadata invalid.');
}
