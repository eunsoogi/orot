import {
  createRecordRepository,
  runMigrations,
  type SqlExecutor,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { runHealthKitAutoSync } from '../autoSync';
import { createHealthKitClient } from '../client';
import { saveHealthKitAutoSyncSelection } from '../autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { observedAt } from '../commonObservations/testSupport/sync';
import { healthKitNativeMock } from './healthKitNativeMock';

/** Fresh protected replay fixture with a known persisted steps anchor. */
export async function stepsFixture(
  afterStatement?: (
    ...input: Parameters<SqlExecutor['execute']>
  ) => Promise<void>,
) {
  const sqlite = openSqliteTestDatabase(':memory:');
  await runMigrations(sqlite.database);
  const database = afterStatement
    ? {
        ...sqlite.database,
        transaction: (
          operation: Parameters<typeof sqlite.database.transaction>[0],
        ) =>
          sqlite.database.transaction(tx =>
            operation({
              ...tx,
              async execute(sql, bindings) {
                const result = await tx.execute(sql, bindings);
                await afterStatement(sql, bindings);
                return result;
              },
            }),
          ),
      }
    : sqlite.database;
  const repository = createRecordRepository(database);
  await saveHealthKitAutoSyncSelection(repository, ['steps'], () => observedAt);
  const old = {
    key: healthKitSampleChangesCheckpointKey('steps', 'steps'),
    value: 'rejected-old',
    updatedAt: observedAt,
  };
  await repository.putSyncCheckpoint(old);
  const native = healthKitNativeMock();
  const now = () => '2026-10-05T10:03:00.000Z';
  const run = () =>
    runHealthKitAutoSync({
      repository,
      healthKit: createHealthKitClient(native, 'ios'),
      now,
    });
  return { sqlite, repository, old, native, now, run };
}
