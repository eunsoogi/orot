import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  captureOverviewAppState,
  captureOverviewNativeExecution,
} from '../../routes/overview/testSupport/overviewHeartForegroundFixture';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  isCurrentLocalRecordRepository,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  openOwnedHealthMonthChart,
  type HealthMonthChartLoader,
} from '../ownedHealthMonthChart';
import { bindRecordsObservationImportOwner } from '../recordsObservationCommits';
import {
  commitRecordsSamples,
  deleteRecordsSamples,
  observation,
} from '../testSupport/recordsObservedCommitFixture';
import { useHealthRecordsMonthRead } from '../useHealthRecordsMonthRead';

jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalRecordRepository: jest.fn(),
  openLocalStorage: jest.fn(),
}));
const native = mockNativeModulePerTest('ConversationExecutionModule');
const window = {
  fromInclusive: '2026-11-01T00:00:00.000Z',
  toInclusive: '2026-11-30T12:00:00.000Z',
};
const day = (date: number) =>
  new Date(Date.UTC(2026, 10, date, 10)).toISOString();
const features = [
  ['heartRate', 'heart_rate'],
  ['restingHeartRate', 'resting_heart_rate'],
  ['walkingHeartRateAverage', 'walking_heart_rate_average'],
] as const;

test.each(features)(
  'mounted %s reads only a matching committed sample on its current protected owner',
  async (feature, category) => {
    const oldPhase = AppState.currentState;
    AppState.currentState = 'active';
    const appState = captureOverviewAppState();
    const protectionEvents = captureOverviewNativeExecution();
    const first = openSqliteTestDatabase(':memory:');
    const different = openSqliteTestDatabase(':memory:');
    let current = true;
    let phaseChangeOnProof = false;
    let replaceOnProof = false;
    let holdReproof: (() => Promise<void>) | undefined;
    try {
      await runMigrations(first.database);
      await runMigrations(different.database);
      const repo = createRecordRepository(first.database);
      const other = createRecordRepository(different.database);
      bindRecordsObservationImportOwner(repo, first.database, () => current);
      bindRecordsObservationImportOwner(other, different.database, () => true);
      native({
        addListener() {},
        removeListeners() {},
        protectedDataAvailable: async () => true,
        encounterProtectedDataGeneration: async () => {
          const hold = holdReproof;
          holdReproof = undefined;
          if (hold) await hold();
          if (phaseChangeOnProof) {
            phaseChangeOnProof = false;
            AppState.currentState = 'background';
          }
          if (replaceOnProof) {
            replaceOnProof = false;
            current = false;
            jest.mocked(openLocalStorage).mockResolvedValue(other);
          }
          return '00000000-0000-0000-0000-000000000001';
        },
      });
      jest.mocked(openLocalStorage).mockResolvedValue(repo);
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(value => value === (current ? repo : other));
      await repo.put(
        'health_observation',
        observation(feature, { id: 'initial', at: day(10), bpm: 72 }),
      );
      const projection = jest.spyOn(repo, 'listHealthObservationMonthChart');
      const load: HealthMonthChartLoader = Object.assign(
        jest.fn(repo.listHealthObservationMonthChart),
        { openOwnedRead: openOwnedHealthMonthChart },
      );
      const view = await renderHook(() =>
        useHealthRecordsMonthRead(category, load, window, 0),
      );
      const measures = () => {
        const actual = view.result.current;
        return actual?.status === 'ready' && actual.value.kind === 'quantity'
          ? actual.value.rows.map(row => row.mean)
          : [];
      };
      try {
        await waitFor(() => expect(measures()).toEqual([72]));
        const actual = { id: 'within-scope', at: day(15), bpm: 94 };
        await act(() => commitRecordsSamples(other, feature, [actual]));
        await act(() =>
          commitRecordsSamples(repo, 'steps', [
            { id: 'unrelated', at: day(16) },
          ]),
        );
        const outside = [
          { id: 'older', at: day(0) },
          { id: 'later', at: day(32) },
        ];
        await act(() => commitRecordsSamples(repo, feature, outside));
        await act(() =>
          commitRecordsSamples(
            createRecordRepository(different.database),
            feature,
            [{ id: 'unbound-writer', at: day(17) }],
          ),
        );
        expect(projection).toHaveBeenCalledTimes(1);
        expect(measures()).toEqual([72]);
        await act(() => commitRecordsSamples(repo, feature, [actual]));
        await waitFor(() => expect(measures()).toEqual([72, 94]));
        expect(projection).toHaveBeenCalledTimes(2);
        expect(projection).toHaveBeenLastCalledWith(category, window);
        await act(() => commitRecordsSamples(repo, feature, [actual]));
        expect(projection).toHaveBeenCalledTimes(2);
        await act(() =>
          commitRecordsSamples(repo, feature, [{ ...actual, bpm: 96 }]),
        );
        await waitFor(() => expect(measures()).toEqual([72, 96]));
        expect(projection).toHaveBeenCalledTimes(3);
        AppState.currentState = 'background';
        await act(() =>
          commitRecordsSamples(repo, feature, [
            { id: 'background', at: day(18) },
          ]),
        );
        await act(() => appState.move('active'));
        expect(projection).toHaveBeenCalledTimes(3);
        expect(measures()).toEqual([72, 96]);

        phaseChangeOnProof = true;
        await act(() =>
          commitRecordsSamples(repo, feature, [
            { id: 'phase-loss-during-admission', at: day(19) },
          ]),
        );
        expect(phaseChangeOnProof).toBe(false);
        expect(projection).toHaveBeenCalledTimes(3);
        expect(measures()).toEqual([72, 96]);
        AppState.currentState = 'active';

        await act(() => appState.move('background'));
        await act(() =>
          commitRecordsSamples(repo, 'heartRate', [], new Set(['native-only'])),
        );
        await act(() => appState.move('active'));
        expect(projection).toHaveBeenCalledTimes(3);
        expect(measures()).toEqual([72, 96]);

        AppState.currentState = 'background';
        await act(() => deleteRecordsSamples(repo, feature, outside));
        for (const miss of outside)
          expect(
            await repo.get('health_observation', observation(feature, miss).id),
          ).toBeNull();
        expect(measures()).toEqual([72, 96]);
        await act(() => appState.move('active'));
        expect(projection).toHaveBeenCalledTimes(3);
        AppState.currentState = 'background';
        await act(() => deleteRecordsSamples(repo, feature, [actual]));
        expect(
          await repo.get('health_observation', observation(feature, actual).id),
        ).toBeNull();
        expect(view.result.current).toBeUndefined();
        expect(projection).toHaveBeenCalledTimes(3);
        await act(() => appState.move('active'));
        await waitFor(() => expect(measures()).not.toContain(96));
        await waitFor(() => expect(view.result.current?.status).toBe('ready'));
        expect(measures()[0]).toBe(72);
        expect(projection).toHaveBeenCalledTimes(4);
        await act(() => appState.move('active'));
        expect(projection).toHaveBeenCalledTimes(4);

        AppState.currentState = 'background';
        const backgroundSeed = { id: 'background', at: day(18) };
        await act(() => deleteRecordsSamples(repo, feature, [backgroundSeed]));
        expect(
          await repo.get(
            'health_observation',
            observation(feature, backgroundSeed).id,
          ),
        ).toBeNull();
        expect(view.result.current).toBeUndefined();
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        holdReproof = () => {
          entered.resolve();
          return release.promise;
        };
        await act(() => appState.move('active'));
        await entered.promise;
        await act(() =>
          protectionEvents.emit({ kind: 'protectedData', available: false }),
        );
        await act(() => release.resolve());
        await act(() =>
          protectionEvents.emit({ kind: 'protectedData', available: true }),
        );
        expect(projection).toHaveBeenCalledTimes(4);
        expect(view.result.current).toBeUndefined();

        const wrongOwnerRead = jest.spyOn(
          other,
          'listHealthObservationMonthChart',
        );
        replaceOnProof = true;
        await act(() =>
          commitRecordsSamples(repo, feature, [
            { id: 'commit-before-owner-switch', at: day(20) },
          ]),
        );
        expect(replaceOnProof).toBe(false);
        expect(current).toBe(false);
        expect(wrongOwnerRead).not.toHaveBeenCalled();
        await act(() =>
          commitRecordsSamples(repo, feature, [{ id: 'retired', at: day(21) }]),
        );
        expect(projection).toHaveBeenCalledTimes(4);
      } finally {
        await view.unmount();
      }
    } finally {
      first.close();
      different.close();
      appState.restore();
      protectionEvents.restore();
      AppState.currentState = oldPhase;
    }
  },
);
