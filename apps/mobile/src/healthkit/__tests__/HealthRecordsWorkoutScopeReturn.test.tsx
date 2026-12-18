import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ContextType } from 'react';
import { AppState } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { captureOverviewAppState } from '../../routes/overview/testSupport/overviewHeartForegroundFixture';
import {
  one,
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { rememberHealthKitAutoSyncRequest } from '../autoSyncCheckpoint';
import type { HealthObservationPageLoader } from '@orot/storage';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { healthKit, page } from '../commonObservations/testSupport/sync';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  bindFixtureRecordsRepository,
  commitFixtureRecordsWorkoutWake,
} from '../testSupport/recordsObservedCommitFixture';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { HealthRecordsDetailScreen } from '../HealthRecordsDetailScreen';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

test.each([
  'same',
  'tab',
  'unrelated',
  'external',
  'version unreadable',
  'raw heart source',
  'retired',
] as const)(
  'keeps a workout month on return and updates on committed events (%s)',
  async mode => {
    const connection = openOpSqliteFileQueue();
    const execute = connection.database.execute.bind(connection.database);
    const lane = await setup(connection);
    const prior = AppState.currentState;
    const app = captureOverviewAppState();
    AppState.currentState = 'active';
    const sibling =
      mode === 'external'
        ? openSqliteTestDatabase(connection.filename)
        : undefined;
    let focused = true;
    const listeners = new Map<string, () => void>();
    const nav = {
      isFocused: () => focused,
      addListener: (name: string, cb: () => void) => {
        listeners.set(name, cb);
        return () => listeners.delete(name);
      },
    } as unknown as NonNullable<ContextType<typeof NavigationContext>>;
    const loader = Object.assign(
      jest.fn(async () => ({ records: [], nextCursor: null })),
      {
        readMonthChart: jest.fn(async () => new Promise<never>(() => {})),
      },
    );
    const view = await renderWithRootSafeArea(
      <NavigationContext.Provider value={nav}>
        <HealthRecordsLibraryScreen
          loadObservations={loader}
          onBack={jest.fn()}
          onOpenHealthImport={jest.fn()}
          onOpenDetail={jest.fn()}
        />
      </NavigationContext.Provider>,
    );
    try {
      await fireEvent.press(
        screen.getByTestId('health-record-filter-workouts'),
      );
      await waitFor(() =>
        expect(screen.getByLabelText(/120 BPM/)).toBeTruthy(),
      );
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
        ...resultFor(q),
        mean: 125,
      }));
      if (mode === 'raw heart source') {
        await bindFixtureRecordsRepository(lane.repository);
        await act(async () => {
          const at = new Date(Date.now() - 70 * 60_000).toISOString();
          await syncCommonObservationChanges({
            feature: 'heartRate',
            repository: lane.repository,
            now: () => new Date().toISOString(),
            healthKit: healthKit([
              page({
                addedSamples: [
                  healthKitSample('heartRate', { startDate: at, endDate: at }),
                ],
                cursor: 'heart-source',
              }),
            ]),
          });
        });
        await waitFor(() =>
          expect(screen.getByLabelText(/125 BPM/)).toBeTruthy(),
        );
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts);
        return;
      }
      const records = loader.mock.calls.length;
      const phase = (state: 'active' | 'inactive' | 'background') => {
        lane.transition(state);
        app.move(state);
      };
      if (mode === 'tab') {
        await act(async () => {
          focused = false;
          listeners.get('blur')?.();
        });
      } else
        await act(async () => {
          phase('inactive');
          phase('background');
        });
      if (mode === 'unrelated')
        await rememberHealthKitAutoSyncRequest(lane.repository, 'sleep', () =>
          new Date().toISOString(),
        );
      if (sibling) {
        await sibling.database.execute(
          "UPDATE health_observations SET payload_json=json_set(payload_json,'$.provenance.source.sourceIdentifier','fixture.changed.workout') WHERE id=?",
          ['healthkit:workouts:' + one],
        );
      }
      if (mode === 'retired')
        await act(() => {
          lane.replaceOwner();
          notifyLocalDataCleared();
        });
      if (mode === 'version unreadable')
        lane.statements.mockImplementation((sql, bindings) =>
          sql === 'PRAGMA data_version'
            ? Promise.resolve({ rows: [] })
            : execute(sql, bindings),
        );
      const beforeSql = lane.statements.mock.calls.length;
      if (mode === 'tab') {
        await act(async () => {
          focused = true;
          listeners.get('focus')?.();
        });
      } else await act(async () => phase('active'));
      if (mode !== 'retired') expect(loader).toHaveBeenCalledTimes(records);
      expect(lane.statements.mock.calls.slice(beforeSql)).toEqual([]);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      if (mode === 'retired') {
        expect(screen.queryByLabelText(/120 BPM|125 BPM/)).toBeNull();
      } else {
        expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      }
      if (mode === 'external') {
        await act(() =>
          commitFixtureRecordsWorkoutWake(lane.repository, 'workouts'),
        );
        expect(await screen.findByLabelText(/125 BPM/)).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      }
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = prior;
      sibling?.close();
      await lane.close();
    }
  },
);

test('read-only Records detail holds its real SQL page across healthy AppState and reloads on committed deletion', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const lane = await setup(openOpSqliteFileQueue());
  const app = captureOverviewAppState();
  const read: HealthObservationPageLoader = (cursor, filter) =>
    lane.repository.listHealthObservationPage(
      cursor ?? null,
      filter ? 100 : 50,
      filter,
    );
  const load = jest.fn(read);
  const view = await renderWithRootSafeArea(
    <HealthRecordsDetailScreen
      loadObservations={load}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category: 'workouts', period: 'all' }}
    />,
  );
  try {
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await expect(load.mock.results[0].value).resolves.toMatchObject({
      nextCursor: null,
    });
    expect(await screen.findByTestId('health-record-row-0')).toBeVisible();
    expect(load).toHaveBeenCalledTimes(1);
    const sql = lane.statements.mock.calls.length;
    await act(async () => {
      lane.transition('inactive');
      app.move('inactive');
      lane.transition('background');
      app.move('background');
      lane.transition('active');
      app.move('active');
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(lane.statements.mock.calls).toHaveLength(sql);
    await act(async () => {
      await commitHealthKitChanges(lane.repository, async writer => {
        return (await writer.delete('health_observation', lane.first.id))
          ? 1
          : 0;
      });
    });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('health-record-row-0')).toBeVisible();
    expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    app.restore();
    AppState.currentState = prior;
    await lane.close();
  }
});
