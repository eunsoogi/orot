import type { AggregateSyncStatusOrder } from '../healthkit/aggregateSyncStatusOrder';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  commonObservationFeatures,
  type CommonObservationFeature,
} from '../healthkit/commonObservations/types';
import {
  derivedInspectionCheckpointKey,
  healthKitAutoSyncRequestKey,
  type DerivedInspectionFeature,
} from '../healthkit/automaticHealthMetadataKeys';
import { DOSE_EVENT_CHECKPOINT_KEY } from '../healthkit/medications/syncTypes';
import { healthKitSampleChangesCheckpointKey } from '../healthkit/sampleChangesCheckpoint';

export type SpecialEmptyObservationAnchor =
  'bloodPressure' | 'sleep' | 'medications';
type AnchorWrite = (
  | {
      kind: 'empty-common-observation-anchor';
      feature: CommonObservationFeature;
    }
  | {
      kind: 'empty-special-observation-anchor';
      feature: SpecialEmptyObservationAnchor;
    }
) & { previous: string | null; next: string; at: string };
export type DerivedInspectionStamp = {
  kind: 'empty-derived-inspection';
  feature: DerivedInspectionFeature;
  requestedAt: string;
  prior: { value: string; updatedAt: string } | null;
  at: string;
};
export type WorkoutReadMetadataWrite =
  | AnchorWrite
  | DerivedInspectionStamp
  | {
      kind: 'auto-sync-status';
      status: 'complete' | 'retryable';
      at: string;
      order?: AggregateSyncStatusOrder;
    };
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
      : write.kind === 'empty-derived-inspection'
        ? await writeDerivedInspection(executor, write)
        : await advanceCursor(executor, write);
  if (result.rows.length === 0 && write.kind !== 'auto-sync-status')
    return false;
  if (result.rows.length !== 1 || result.rows[0]?.advanced !== 1)
    throw new Error('HealthKit metadata write receipt invalid.');
  return true;
}

function advanceCursor(executor: SqlExecutor, write: AnchorWrite) {
  const { previous, next, at } = write;
  const key = validateWorkoutMetadataAnchor(write);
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
export function validateWorkoutMetadataAnchor(write: AnchorWrite) {
  const { feature, previous, next, at } = write;
  if (
    (previous !== null && (typeof previous !== 'string' || !previous)) ||
    typeof next !== 'string' ||
    !next ||
    next === previous ||
    typeof at !== 'string' ||
    !Number.isFinite(Date.parse(at))
  )
    throw new Error('HealthKit anchor metadata invalid.');
  if (write.kind === 'empty-common-observation-anchor') {
    if (commonObservationFeatures.includes(write.feature))
      return healthKitSampleChangesCheckpointKey(write.feature, write.feature);
  } else if (write.kind === 'empty-special-observation-anchor') {
    if (feature === 'bloodPressure' || feature === 'sleep')
      return healthKitSampleChangesCheckpointKey(feature, feature);
    if (feature === 'medications') return DOSE_EVENT_CHECKPOINT_KEY;
  }
  throw new Error('HealthKit anchor metadata invalid.');
}

export function assertDerivedInspectionMetadata(write: DerivedInspectionStamp) {
  const { feature, requestedAt, prior, at } = write;
  const validDate = (value: unknown) =>
    typeof value === 'string' && Number.isFinite(Date.parse(value));
  if (
    (feature !== 'restingHeartRate' && feature !== 'walkingHeartRateAverage') ||
    !validDate(requestedAt) ||
    !validDate(at) ||
    Date.parse(at) < Date.parse(requestedAt) ||
    (prior !== null &&
      (!validDate(prior?.updatedAt) || typeof prior?.value !== 'string'))
  )
    throw new Error('HealthKit derived inspection metadata invalid.');
}

function writeDerivedInspection(
  executor: SqlExecutor,
  write: DerivedInspectionStamp,
) {
  assertDerivedInspectionMetadata(write);
  const { feature, requestedAt, prior, at } = write;
  const key = derivedInspectionCheckpointKey(feature);
  // One protected write proves both exact opt-in and the retry marker snapshot.
  // This path is never used if the importer has enrichment records to process.
  return executor.execute(
    `INSERT INTO main.healthkit_sync_checkpoints (checkpoint_key, value, updated_at)
     SELECT ?, 'attempted', ?
     WHERE EXISTS (
       SELECT 1 FROM main.healthkit_sync_checkpoints
       WHERE checkpoint_key=? AND value='requested' AND updated_at=?
     ) AND (? IS NULL OR EXISTS (
       SELECT 1 FROM main.healthkit_sync_checkpoints
       WHERE checkpoint_key=? AND value=? AND updated_at=?
     ))
     ON CONFLICT(checkpoint_key) DO UPDATE SET value='attempted', updated_at=excluded.updated_at
     WHERE healthkit_sync_checkpoints.value=? AND healthkit_sync_checkpoints.updated_at=?
     RETURNING 1 AS advanced`,
    [
      key,
      at,
      healthKitAutoSyncRequestKey(feature),
      requestedAt,
      prior?.updatedAt ?? null,
      key,
      prior?.value ?? null,
      prior?.updatedAt ?? null,
      prior?.value ?? null,
      prior?.updatedAt ?? null,
    ],
  );
}
