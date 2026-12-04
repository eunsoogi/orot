import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from './opSqliteFileQueueFixture';
import { guardedNativeDatabase } from '../src/storage/protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../src/storage/workoutStepAnchorContract';
import { seedCoveredRecordsMemory } from './appRecordsCoveredInvalidation';
import { healthKitAutoSyncCheckpointKey } from '../src/healthkit/autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../src/healthkit/sampleChangesCheckpoint';
const before = '2026-12-01T00:00:00.000Z';
export const mediaTitle = 'Synthetic foreground document';
export const memoryId = 'synthetic-foreground-memory';
export const memoryRow = 'records-recent-source-memory:agent:' + memoryId;
export const key = 'unchanged-anchor';

export async function appRecordsForegroundFixture(requested: boolean) {
  const db = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(
    db.database,
    undefined,
    async (work, observe) => {
      // Model the native terminal receipt only after fixture SQLite settles.
      await db.database.transaction(work);
      observe('committed');
    },
  );
  await runMigrations(database);
  const repository = bindProtectedLocalRepositories(
    createRecordRepository(database),
    database,
    () => true,
  );
  const source: Parameters<typeof repository.put<'source_record'>>[1] = {
    id: 'synthetic-foreground-document',
    sourceKind: 'medical_document',
    ingestedAt: before,
    title: mediaTitle,
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  await repository.put('source_record', source);
  await seedCoveredRecordsMemory(database, memoryId, before);
  if (requested) {
    await repository.putSyncCheckpoint({
      key: healthKitAutoSyncCheckpointKey('workouts'),
      value: 'requested',
      updatedAt: before,
    });
    await repository.putSyncCheckpoint({
      key: healthKitSampleChangesCheckpointKey('workouts', 'workouts'),
      value: key,
      updatedAt: before,
    });
  }
  return { db, database, repository, source };
}
export function observeRecordsForegroundSql(
  db: ReturnType<typeof openOpSqliteFileQueue>,
) {
  let media = 0;
  let stamps = 0;
  let materials = 0;
  const statements: string[] = [];
  db.observeControl(query => statements.push(query));
  db.observeSubmit(query => {
    statements.push(query);
    if (
      query.includes(
        'SELECT id, recent_created_at_ms AS clock FROM agent_memory_records',
      )
    )
      materials++;
    if (
      query.includes('total_changes() AS local, schema_version, data_version')
    )
      stamps++;

    if (
      query.includes(
        'FROM source_records INDEXED BY source_records_recent_page_idx',
      )
    )
      media++;
  });

  return {
    statements,
    get media() {
      return media;
    },
    get stamps() {
      return stamps;
    },
    get materials() {
      return materials;
    },
  };
}
