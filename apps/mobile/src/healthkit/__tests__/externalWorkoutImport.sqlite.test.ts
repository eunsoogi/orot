import { open, type DB } from '@op-engineering/op-sqlite';
import { NativeModules, Platform } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';
import { openLocalStorage } from '../../storage/secureDatabase';
import { healthKitSample } from '../commonObservations/testSupport';
import { page } from '../commonObservations/testSyncSupport';
import { listLocalHealthObservationPage } from '../healthObservationLibrary';
import type { HealthKitNativeModule } from '../types';

// Run Metro's lazy local entry points in Jest's CommonJS runtime.
function mockLoadLocalEntryPoint(path: string) {
  const { readFileSync } = require('node:fs');
  const { dirname, resolve } = require('node:path');
  const { runInNewContext } = require('node:vm');
  const { transformSync } = require('@babel/core');
  const resolveModule = (
    require as NodeRequire & {
      resolve(name: string, options?: { paths: string[] }): string;
    }
  ).resolve;
  const filename = resolveModule(path);
  const transformed = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    presets: [resolveModule('@react-native/babel-preset')],
    plugins: [
      resolveModule('@babel/plugin-transform-dynamic-import', {
        paths: [resolveModule('@babel/preset-env')],
      }),
    ],
  });
  const module = { exports: {} };
  runInNewContext(transformed.code, {
    module,
    exports: module.exports,
    require: (name: string) =>
      require(name.startsWith('.') ? resolve(dirname(filename), name) : name),
  });
  return module.exports;
}
jest.mock('../autoSyncLocal', () =>
  mockLoadLocalEntryPoint('../autoSyncLocal'),
);
jest.mock('../healthObservationLibrary', () =>
  mockLoadLocalEntryPoint('../healthObservationLibrary'),
);
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    WHEN_UNLOCKED: 'unlocked',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device',
  },
  getGenericPassword: jest.fn(async ({ service }: { service: string }) =>
    service.includes('initialization')
      ? { username: 'state', password: 'ready' }
      : { username: 'database', password: 'a'.repeat(64) },
  ),
  setGenericPassword: jest.fn(async () => true),
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(async () => 'present'),
  isDatabaseKeyBackupEligible: jest.fn(async () => false),
  migrateDatabaseKeyForBackup: jest.fn(async () => {}),
}));

test('local workout review and incremental sync retain an external workout once the native bridge returns it', async () => {
  const file = openOpSqliteFileQueue();
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= file.close());
  const nativeBefore = NativeModules.HealthKitModule;
  const platformBefore = Platform.OS;
  const transactionWithSettlement: NativeSettledTransaction = async (
    work,
    report,
  ) => {
    await file.database.transaction(work);
    report('committed');
  };
  jest.mocked(open).mockReturnValue({
    ...file.database,
    closeAsync: close,
    closeOwnedPhysical: close,
    selectOwnedTransactions: () => {},
    transactionWithSettlement,
  } as unknown as DB);

  const apple = healthKitSample('workouts', {
    id: 'AAAAAAAA-1111-4111-8111-111111111111',
    sourceIdentifier: 'com.apple.Health',
    sourceName: 'Synthetic Apple workout',
    startDate: '2026-10-04T10:00:00.125Z',
    endDate: '2026-10-04T11:00:00.875Z',
    value: 42.5,
    sourceRepresentation: undefined,
  });
  // The paused workout has the same wall interval and duration as the Apple
  // control. Only its HealthKit UUID and source distinguish it.
  const external = {
    ...apple,
    id: 'BBBBBBBB-2222-4222-8222-222222222222',
    sourceIdentifier: 'org.example.synthetic.workout',
    sourceName: 'Synthetic external workout',
  };
  const steps = healthKitSample('steps', { id: 'synthetic-steps' });
  const requestReadAuthorizations = jest.fn<
    ReturnType<HealthKitNativeModule['requestReadAuthorizations']>,
    Parameters<HealthKitNativeModule['requestReadAuthorizations']>
  >(async features => ({
    availability: 'available',
    requestStatus: 'completed',
    readAuthorization: 'notObservable',
    requestedFeatures: features,
    unsupportedFeatures: [],
  }));
  const querySampleChanges = jest.fn<
    ReturnType<HealthKitNativeModule['querySampleChanges']>,
    Parameters<HealthKitNativeModule['querySampleChanges']>
  >();
  // Model separately whether an existing workout is in the returned page.
  // The native authorization receipt cannot disclose a HealthKit read grant.
  querySampleChanges.mockImplementation(async ({ feature, cursor }) => {
    if (feature === 'steps')
      return page({
        addedSamples: cursor ? [] : [steps],
        cursor: 'steps-1',
      });
    if (feature !== 'workouts') throw new Error('Unexpected native query.');
    return queryWorkouts(cursor);
  });
  const queryWorkouts = jest
    .fn<
      ReturnType<HealthKitNativeModule['querySampleChanges']>,
      [string | null]
    >()
    .mockResolvedValueOnce(page({ addedSamples: [apple], cursor: 'workout-1' }))
    .mockResolvedValueOnce(page({ cursor: 'workout-1' }))
    .mockResolvedValueOnce(
      page({ addedSamples: [apple, external], cursor: 'workout-2' }),
    )
    .mockResolvedValueOnce(
      page({ addedSamples: [external], cursor: 'workout-3' }),
    )
    .mockResolvedValueOnce(
      page({ deletedSampleIds: [external.id], cursor: 'workout-4' }),
    );

  const read = async (category: 'workouts' | 'steps') =>
    (
      await listLocalHealthObservationPage(null, {
        category,
        fromInclusive: '2026-10-01T00:00:00.000Z',
        toInclusive: '2026-11-01T00:00:00.000Z',
      })
    ).records;
  const selection = ['steps', 'workouts'] as const;
  const complete = { status: 'complete', attemptedFeatures: selection };
  const workoutId = (uuid: string) => 'healthkit:workouts:' + uuid;

  try {
    Platform.OS = 'ios';
    NativeModules.HealthKitModule = {
      requestReadAuthorizations,
      querySampleChanges,
    };
    const {
      configureLocalHealthKitAutoSync,
      loadLocalHealthKitAutoSyncSelection,
      requestAndSyncLocalHealthKit,
      saveLocalHealthKitAutoSyncSelection,
      syncLocalPreviouslyRequestedHealthKit,
    } = require('../autoSyncLocal') as typeof import('../autoSyncLocal');
    const committed = jest.fn();
    const canStart = () => true;
    await saveLocalHealthKitAutoSyncSelection(selection, committed, canStart);
    expect(committed).toHaveBeenCalledTimes(1);
    expect(await loadLocalHealthKitAutoSyncSelection()).toEqual(selection);
    expect(requestReadAuthorizations).not.toHaveBeenCalled();
    expect(querySampleChanges).not.toHaveBeenCalled();
    const onAuthorizationSettled = jest.fn();
    await expect(
      requestAndSyncLocalHealthKit({ canStart, onAuthorizationSettled }),
    ).resolves.toEqual(complete);
    expect(onAuthorizationSettled).toHaveBeenCalledTimes(1);
    await expect(syncLocalPreviouslyRequestedHealthKit()).resolves.toEqual(
      complete,
    );
    expect((await read('workouts')).map(record => record.id)).toEqual([
      workoutId(apple.id),
    ]);
    const originalSteps = await read('steps');
    expect(originalSteps).toHaveLength(1);

    await expect(configureLocalHealthKitAutoSync(selection)).resolves.toEqual(
      complete,
    );
    const imported = await read('workouts');
    expect(imported.map(record => record.id)).toEqual([
      workoutId(apple.id),
      workoutId(external.id),
    ]);
    expect(imported[1]).toMatchObject({
      effectiveAt: external.startDate,
      endedAt: external.endDate,
      value: { amount: external.value, unit: 'min' },
      provenance: {
        sourceRecordIds: [external.id],
        source: {
          sourceIdentifier: external.sourceIdentifier,
          sourceName: external.sourceName,
        },
      },
    });

    await expect(syncLocalPreviouslyRequestedHealthKit()).resolves.toEqual(
      complete,
    );
    expect(await read('workouts')).toEqual(imported);
    await expect(syncLocalPreviouslyRequestedHealthKit()).resolves.toEqual(
      complete,
    );
    expect(await read('workouts')).toEqual([imported[0]]);
    expect(await read('steps')).toEqual(originalSteps);
    expect(queryWorkouts.mock.calls.flat()).toEqual([
      null,
      'workout-1',
      null,
      'workout-2',
      'workout-3',
    ]);
    expect(requestReadAuthorizations).toHaveBeenCalledTimes(2);
    expect(requestReadAuthorizations).toHaveBeenCalledWith(selection);
    const repository = await openLocalStorage();
    expect(
      await repository.getSyncCheckpoint('healthkit:workouts:workouts'),
    ).toMatchObject({ value: 'workout-4' });
  } finally {
    NativeModules.HealthKitModule = nativeBefore;
    Platform.OS = platformBefore;
    await close();
  }
});
