import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { configureHealthKitAutoSync } from '../../healthkit/autoSyncSettings';
import { loadHealthKitAutoSyncStatus } from '../../healthkit/autoSyncCheckpoint';
import { page } from '../../healthkit/commonObservations/testSupport/sync';
import { observeHealthImportDiagnostics } from '../../healthkit/healthImportDiagnostic';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';

const now = () => '2026-12-02T06:45:00.000Z';
const features = ['heartRate', 'workouts'] as const;
const startDate = '2026-11-30T12:00:00.000Z';
const pulse = {
  id: 'synthetic-unlinked-pulse',
  typeIdentifier: 'HKQuantityTypeIdentifierHeartRate',
  startDate,
  endDate: startDate,
  sourceIdentifier: 'com.orot.healthkit.synthetic',
  sourceName: 'Synthetic general pulse',
  value: 195,
  unit: 'count/min',
};
const workouts = ['2026-11-28', '2026-11-30'].map((date, i) => ({
  id: 'E216C120-A4D5-42AB-880D-7AA92F6826A' + (i + 1),
  typeIdentifier: 'HKWorkoutTypeIdentifier',
  startDate: date + 'T12:00:00.000Z',
  endDate: date + 'T12:30:00.000Z',
  sourceIdentifier: 'com.orot.healthkit.synthetic.workouts',
  sourceName: 'Synthetic workout source',
  value: 30,
  unit: 'min',
  workoutActivityType: 37,
  workoutActivityName: 'running',
}));

test.each(['complete', 'owner', 'statement', 'settlement'] as const)(
  'distinguishes the aggregate status write from imported fixture records (%s)',
  async failure => {
    const fixture = openOpSqliteFileQueue();
    let statusTransaction = false;
    let workoutQueried = false;
    const observe = jest.fn();
    const stop = observeHealthImportDiagnostics(observe);
    const owner = guardedNativeDatabase(
      fixture.database,
      undefined,
      async (work, settled) => {
        statusTransaction = false;
        try {
          await fixture.database.transaction(tx =>
            work({
              ...tx,
              execute(query, bindings) {
                if (
                  query.includes("VALUES ('healthkit:auto-sync:last-status'")
                ) {
                  statusTransaction = true;
                  if (failure === 'statement')
                    return Promise.reject(
                      new Error('Synthetic statement error'),
                    );
                }
                return tx.execute(query, bindings);
              },
              commit() {
                // Reject before committing so actual SQLite rolls this write back.
                if (statusTransaction && failure === 'settlement')
                  throw new Error('Synthetic commit error');
                return tx.commit();
              },
            }),
          );
          settled('committed');
        } catch (error) {
          settled('rolled_back');
          throw error;
        }
      },
    );
    try {
      await prepareBorrowedDatabase(owner);
      const repository = bindProtectedLocalRepositories(
        createRecordRepository(owner),
        owner,
        () => failure !== 'owner' || !workoutQueried,
      );
      const result = await configureHealthKitAutoSync(features, {
        repository,
        now,
        healthKit: {
          requestReadAuthorizations: async () => ({
            availability: 'available',
            requestStatus: 'completed',
            readAuthorization: 'notObservable',
            requestedFeatures: features,
            unsupportedFeatures: [],
          }),
          querySampleChanges: async ({ feature, sampleKind }) => {
            if (feature === 'workouts') workoutQueried = true;
            return page({
              cursor: `${feature}:${sampleKind}:anchor-v1`,
              addedSamples: feature === 'heartRate' ? [pulse] : workouts,
            });
          },
        },
      });
      expect(result.status).toBe(
        failure === 'complete' ? 'complete' : 'retryable',
      );
      expect(await repository.list('health_observation')).toHaveLength(3);
      expect((await loadHealthKitAutoSyncStatus(repository))?.status).toBe(
        failure === 'complete' ? 'complete' : undefined,
      );
      expect(observe.mock.calls.flat()).toEqual([
        'authorization_started',
        'authorization_completed',
        ...(failure === 'complete'
          ? []
          : [
              `status_write_${failure}`,
              `status_write_${failure}`,
              'status_write_failed',
            ]),
      ]);
    } finally {
      stop();
      await fixture.close();
    }
  },
);
