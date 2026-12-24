import { act } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import {
  captureOverviewAppState,
  captureOverviewNativeExecution,
} from '../../routes/overview/testSupport/overviewHeartForegroundFixture';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  isCurrentLocalRecordRepository,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { bindOverviewPointCommitOwner } from '../../routes/overview/overviewPointCommits';
import { healthRecordPeriodStart } from '../healthRecordsLibraryModel';
import { bindRecordsObservationImportOwner } from '../recordsObservationCommits';
import { mountRecordsObservationViews } from '../testSupport/mountRecordsObservationViews';

import {
  commitAutomaticObservationSamples as commit,
  assertAutomaticObservationRollback,
  commitUnifiedObservationSamples,
  automaticObservationId as idFor,
  observationsOutsideWindow,
  hour,
  instant,
  type AutomaticObservationSeed as Seed,
} from '../testSupport/automaticRecordsObservationFixture';

jest.mock('../healthObservationLibrary', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/healthkit/healthObservationLibrary'),
);
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalRecordRepository: jest.fn(),
  openLocalStorage: jest.fn(),
}));

const native = mockNativeModulePerTest('ConversationExecutionModule');
test.each([
  ['heartRate', 'heart_rate'],
  ['restingHeartRate', 'resting_heart_rate'],
  ['walkingHeartRateAverage', 'walking_heart_rate_average'],
  ['workouts', 'workouts'],
  ['bodyMass', 'body_mass'],
  ['steps', 'steps'],
  ['bloodPressure', 'blood_pressure'],
  ['sleep', 'sleep'],
] as const)(
  '%s updates the open chart and category summary exactly once per scoped durable import',
  async (feature, category) => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const protection = captureOverviewNativeExecution();
    const first = openSqliteTestDatabase(':memory:');
    const foreign = openSqliteTestDatabase(':memory:');
    let current = true;
    try {
      await runMigrations(first.database);
      await runMigrations(foreign.database);
      const repo = createRecordRepository(first.database);
      const other = createRecordRepository(foreign.database);
      bindRecordsObservationImportOwner(repo, first.database, () => current);
      bindOverviewPointCommitOwner(repo, first.database, () => current);
      bindRecordsObservationImportOwner(other, foreign.database, () => true);
      native({
        addListener() {},
        removeListeners() {},
        protectedDataAvailable: async () => true,
        encounterProtectedDataGeneration: async () =>
          '00000000-0000-0000-0000-000000000001',
      });
      jest.mocked(openLocalStorage).mockResolvedValue(repo);
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(value => value === (current ? repo : other));
      const now = new Date().toISOString();
      const from = healthRecordPeriodStart('month', now)!.getTime();
      const middle = from + Math.floor((Date.parse(now) - from) / 2);
      const base: Seed = {
        id: 'before',
        at: instant(middle - 48 * hour),
        value: 72,
      };
      const added: Seed = { id: 'added', at: instant(middle), value: 94 };
      expect(await commit(repo, first.database, feature, [base])).toBe(
        'complete',
      );
      const {
        chartReads,
        pageReads,
        summary,
        window,
        view,
        chart,
        records,
        count,
        canonical,
        assertCurrent,
        readPage,
      } = await mountRecordsObservationViews(repo, category);
      const next = async (
        seeds: Seed[],
        deleted: string[] = [],
        target = repo,
      ) =>
        act(async () => {
          expect(
            await commit(
              target,
              target === repo ? first.database : foreign.database,
              feature,
              seeds,
              deleted,
            ),
          ).toBe('complete');
        });
      try {
        await assertCurrent(1);
        const initial = await canonical();
        await next([added], [], other);
        await act(async () => {
          expect(
            await commit(
              repo,
              first.database,
              feature === 'steps' ? 'bodyMass' : 'steps',
              [added],
            ),
          ).toBe('complete');
        });
        const outside = observationsOutsideWindow(
          from,
          Date.parse(window.toInclusive),
        );
        await next(outside);
        await next(outside.map(seed => ({ ...seed, value: seed.value + 1 })));
        await next(
          [],
          outside.map(seed => seed.id),
        );
        expect(chart()).toEqual(initial.chart);
        expect(records()).toEqual(initial.records);
        expect(count()).toBe(1);
        expect(chartReads).toHaveBeenCalledTimes(1);
        await act(() =>
          assertAutomaticObservationRollback(repo, first.database, feature, {
            id: 'rollback',
            at: added.at,
            value: 91,
          }),
        );
        expect(count()).toBe(1);
        expect(chartReads).toHaveBeenCalledTimes(1);
        await next([added]);
        expect(
          await repo.get('health_observation', idFor(feature, added.id)),
        ).not.toBeNull();
        expect((await canonical()).chart).not.toEqual(initial.chart);
        await assertCurrent(2);
        await act(async () => {
          expect(await commit(repo, first.database, feature, [added])).toBe(
            'noChange',
          );
        });
        expect(chartReads).toHaveBeenCalledTimes(2);
        expect(count()).toBe(2);
        await next([{ ...added, value: 96 }]);
        await assertCurrent(3);
        // A mixed deletion/addition is one durable transaction, not two reads.
        await next(
          [{ id: 'replacement', at: instant(middle + 24 * hour), value: 97 }],
          [base.id],
        );
        expect(
          await repo.get('health_observation', idFor(feature, base.id)),
        ).toBeNull();
        await assertCurrent(4);
        await act(() => app.move('background'));
        await act(() => app.move('active'));
        expect(chartReads).toHaveBeenCalledTimes(4);
        expect(count()).toBe(4);
        // A row committed while the page reader's prior SQLite snapshot
        // is held can neither paint that stale snapshot nor overlap another read.
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        pageReads.mockImplementationOnce(async (...args) => {
          const snapshot = await readPage(...args);
          entered.resolve();
          await release.promise;
          return snapshot;
        });
        let pending: Promise<void> | undefined;
        await act(async () => {
          pending = summary.result.current.reload(category);
          await entered.promise;
        });
        await next([
          { id: 'raced', at: instant(middle + 48 * hour), value: 98 },
        ]);
        expect(count()).toBe(5);
        expect(
          records().some(record => record.id === idFor(feature, 'raced')),
        ).toBe(false);
        await act(async () => {
          release.resolve();
          await pending;
        });
        await assertCurrent(5, 6);
        await act(async () => {
          expect(
            (
              await commitUnifiedObservationSamples(repo, feature, [
                { id: 'explicit', at: instant(middle + 72 * hour), value: 95 },
              ])
            ).status,
          ).toBe('complete');
        });
        await assertCurrent(6, 7);
        current = false;
        const foreignPage = jest.spyOn(other, 'listHealthObservationPage');
        const foreignChart = jest.spyOn(
          other,
          'listHealthObservationMonthChart',
        );
        jest.mocked(openLocalStorage).mockResolvedValue(other);
        await next([
          { id: 'retired', at: instant(middle + 48 * hour), value: 98 },
        ]);
        expect(chartReads).toHaveBeenCalledTimes(6);
        expect(count()).toBe(7);
        expect(foreignPage).not.toHaveBeenCalled();
        expect(foreignChart).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
        await summary.unmount();
      }
    } finally {
      first.close();
      foreign.close();
      app.restore();
      protection.restore();
      AppState.currentState = previous;
    }
  },
);
