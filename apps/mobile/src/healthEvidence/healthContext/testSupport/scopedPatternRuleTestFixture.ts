import type { SqlDatabase } from '@orot/storage';
import {
  createScopedRecordMutationWitness,
  type ScopedMutationRule,
} from '../../../storage/scopedRecordMutationWitness';
import { settledRecordMutation } from '../../../storage/protectedReadEpoch';

/** Canonical marker and staleness table shapes used by the stock read. */
export async function prepareScopedPatternMarkers(database: SqlDatabase) {
  await database.execute(
    'CREATE TABLE source_deletion_tombstones (source_id TEXT PRIMARY KEY NOT NULL)',
  );
  await database.execute(
    'CREATE TABLE agent_memory_removed_sources (source_id TEXT PRIMARY KEY NOT NULL)',
  );
  await database.execute(
    'CREATE TABLE typed_deletion_markers (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (marker_table, source_id, kind))',
  );
  await database.execute(
    'CREATE TABLE transcript_artifact_staleness (transcript_id TEXT NOT NULL, artifact_kind TEXT NOT NULL, artifact_id TEXT NOT NULL, superseded_segment_id TEXT NOT NULL, current_segment_id TEXT NOT NULL, invalidated_at TEXT NOT NULL, PRIMARY KEY (artifact_kind, artifact_id, current_segment_id))',
  );
}
export async function armPatternRuleTest(
  database: SqlDatabase,
  rules: readonly ScopedMutationRule[],
) {
  const slot: {
    value?: NonNullable<
      Awaited<ReturnType<typeof createScopedRecordMutationWitness>>
    >;
  } = {};
  await database.transaction(async tx => {
    slot.value = await createScopedRecordMutationWitness(
      database,
      tx,
      rules,
      () => true,
    );
  });
  const epoch = settledRecordMutation(database);
  if (!slot.value || epoch === undefined)
    throw Error('Missing actual native rule witness.');
  return { witness: slot.value, epoch };
}
