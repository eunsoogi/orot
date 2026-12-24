import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { runHealthKitAutoSyncFeature } from '../autoSyncFeature';
import { createUnifiedFeatureImporter } from '../unifiedImport/featureImporter';
import { correlation } from '../bloodPressure/testSupport';
import { bloodPressureObservationId } from '../bloodPressure/types';
import { healthKitSample } from '../commonObservations/testSupport';
import { commonObservationRecordId } from '../commonObservations/mapper';
import {
  sample as sleepSample,
  page,
  sleepRecordId,
} from '../sleep/testSupport/sleepImporterFixtures';
import { captureOverviewSleepCommit } from '../../routes/overview/overviewSleepCommits';
import type { HealthKitAutoSyncFeature } from '../autoSyncCheckpoint';

/** Synthetic native snapshots still exercise the actual feature import and SQLite transaction. */
type Feature = Exclude<HealthKitAutoSyncFeature, 'medications'>;
export type AutomaticObservationSeed = {
  id: string;
  at: string;
  value: number;
  durationMs?: number;
};
export const instant = (value: number) => new Date(value).toISOString();
export const hour = 3_600_000;
/** Fully disjoint nonzero intervals exercise the recorded start/end receipt. */
export function observationsOutsideWindow(
  from: number,
  to: number,
): AutomaticObservationSeed[] {
  return [
    { id: 'old', at: instant(from - 48 * hour), value: 82, durationMs: hour },
    { id: 'future', at: instant(to + 48 * hour), value: 86, durationMs: hour },
  ];
}
let cursor = 0;
function snapshotsFor(
  feature: Feature,
  seeds: readonly AutomaticObservationSeed[],
) {
  return seeds.map(seed =>
    feature === 'bloodPressure'
      ? correlation(seed.id, seed.value + 50, 80, seed.at)
      : feature === 'sleep'
        ? sleepSample(seed.id, {
            startDate: seed.at,
            endDate: instant(Date.parse(seed.at) + seed.value * 60_000),
          })
        : healthKitSample(feature, {
            id: seed.id,
            startDate: seed.at,
            endDate: instant(
              Date.parse(seed.at) +
                (seed.durationMs ?? (feature === 'workouts' ? 60_000 : 0)),
            ),
            value: seed.value,
          }),
  );
}
export async function commitAutomaticObservationSamples(
  repo: RecordRepository,
  database: SqlDatabase,
  feature: Feature,
  seeds: readonly AutomaticObservationSeed[],
  deleted: readonly string[] = [],
) {
  return runHealthKitAutoSyncFeature(
    feature,
    new Date().toISOString(),
    {
      repository: repo,
      healthKit: {
        querySampleChanges: async () =>
          page(snapshotsFor(feature, seeds), 'receipt-' + ++cursor, deleted),
      },
      now: () => new Date().toISOString(),
      sleepImportCommit: captureOverviewSleepCommit(() => database),
    },
    { replayWorkouts: false, refreshDoseHistory: false },
  );
}
export function automaticObservationId(feature: Feature, id: string) {
  return feature === 'bloodPressure'
    ? bloodPressureObservationId(id, 'systolic')
    : feature === 'sleep'
      ? sleepRecordId(id)
      : commonObservationRecordId(feature, id);
}

/** Fail after real writes but before SQLite settles; no source receipt may publish. */
export async function assertAutomaticObservationRollback(
  repo: RecordRepository,
  database: SqlDatabase,
  feature: Feature,
  seed: AutomaticObservationSeed,
) {
  const stockTransaction = repo.transaction.bind(repo);
  const transaction = jest.spyOn(repo, 'transaction');
  transaction.mockImplementationOnce(operation =>
    stockTransaction(async (writer, sql) => {
      await operation(writer, sql);
      throw new Error('synthetic rollback before settlement');
    }),
  );
  try {
    await expect(
      commitAutomaticObservationSamples(repo, database, feature, [seed]),
    ).rejects.toThrow('synthetic rollback before settlement');
  } finally {
    transaction.mockRestore();
  }
  expect(
    await repo.get(
      'health_observation',
      automaticObservationId(feature, seed.id),
    ),
  ).toBeNull();
}

/** The explicit Settings path instruments the same typed writer, not another owner. */
export function commitUnifiedObservationSamples(
  repo: RecordRepository,
  feature: Feature,
  seeds: readonly AutomaticObservationSeed[],
) {
  return createUnifiedFeatureImporter({
    now: () => new Date().toISOString(),
    healthKit: {
      querySampleChanges: async () =>
        page(snapshotsFor(feature, seeds), 'receipt-' + ++cursor),
      async queryMedicationDefinitions() {
        throw new Error('Unexpected medication query');
      },
    },
  })(
    feature,
    {
      availability: 'available',
      requestStatus: 'completed',
      readAuthorization: 'notObservable',
    },
    repo,
    { query: operation => operation(), persist: operation => operation() },
  );
}
