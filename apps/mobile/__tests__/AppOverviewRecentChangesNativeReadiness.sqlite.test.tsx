import { notifyOverviewHeartRateImportCommitted } from '../src/healthkit/workoutImportEvents';
import { act, render, screen } from '@testing-library/react-native';
import App from '../App';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { healthObservation } from '../../../packages/storage/__tests__/localQueryTestSupport';
import { captureOverviewAppState } from '../src/routes/overview/testSupport/overviewHeartForegroundFixture';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

let mockReader: Awaited<ReturnType<typeof fixture>>['read'];
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../src/storage/secureDatabase', () => {
  const original = jest.requireActual('../src/storage/secureDatabase');
  const mocked = Object.create(original);
  Object.defineProperty(mocked, 'readIsolatedOverview', {
    get: () => mockReader,
  });
  return mocked;
});
jest.mock('../src/routes/overview/readOverviewHeartWorkout', () => ({
  unavailableOverviewWorkout: { status: 'unavailable' },
  readOverviewHeartWorkout: jest.fn(async () => ({
    result: { status: 'unavailable' },
  })),
}));
jest.mock('../src/healthkit/commonObservations/importLocal', () => ({
  importLocalCommonObservations: jest.fn(),
}));
jest.mock('../src/healthkit/bloodPressure/importLocal', () => ({
  importLocalBloodPressure: jest.fn(),
  listLocalBloodPressureObservations: jest.fn(),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const lock = '11111111-1111-1111-1111-111111111111';
const window = '22222222-2222-2222-2222-222222222222';
const change = 'overview-recent-change-heartRate';
const skeleton = 'overview-recent-changes-skeleton';
const viewport = 'overview-overview-sections';

test.each(['ordinary', 'retired-scene', 'committed-writer'] as const)(
  'Recent Changes keeps its mounted data on resume and handles committed writes: %s',
  async mode => {
    jest.useFakeTimers();
    jest.setSystemTime(first);
    const f = await fixture();
    mockReader = f.read;
    const appState = captureOverviewAppState();
    const appointments = createAppointmentStore();
    let scene: 'ready' | 'pending' = 'ready';
    let active = 1;
    const overviewSceneReadiness = jest.fn(async () => scene);
    const overviewChartForegroundStamp = jest.fn(async () =>
      scene === 'ready' ? { lock, window, active } : null,
    );
    Object.assign(NativeModules.ConversationExecutionModule, {
      overviewSceneReadiness,
      overviewChartForegroundStamp,
    });
    const workouts = jest.mocked(readOverviewHeartWorkout);
    workouts.mockClear();
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await saveOverviewWidgetSelection(f.repository, ['heartRate']);
      for (const [id, date, amount] of [
        ['recent-week', '2026-11-28T09:00:00.000Z', 72],
        ['previous-week', '2026-11-20T09:00:00.000Z', 64],
      ] as const) {
        // Completed local days only: today's seeded point is excluded.
        await f.repository.put('health_observation', {
          ...healthObservation(id, 'heart_rate', date),
          ingestedAt: '2026-11-29T09:30:00.000Z',
          value: { kind: 'quantity', amount, unit: 'count/min' },
        });
      }
      view = await render(
        <App
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
        />,
      );
      const metric = await screen.findByTestId(change);
      const label = metric.props.accessibilityLabel;
      expect(label).toContain('64 BPM');
      expect(label).toContain('72 BPM');
      const root = screen.getByTestId(viewport);
      const reads = () =>
        f.queries.filter(sql => sql.includes('quantity_sources')).length;
      const admittedReads = reads();
      const initialWorkouts = workouts.mock.calls.length;
      expect(admittedReads).toBe(1);
      expect(initialWorkouts).toBe(1);
      const stampReads = overviewChartForegroundStamp.mock.calls.length;
      const sceneReads = overviewSceneReadiness.mock.calls.length;
      const beforeReturn = f.queries.length;
      await act(async () => {
        scene = 'pending';
        appState.move('inactive');
        appState.move('background');
        appState.move('active');
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind:
            mode === 'retired-scene'
              ? 'overview-scene-retired'
              : 'overview-scene',
        });
      });
      expect(screen.getByTestId(change)).toBe(metric);
      expect(screen.getByTestId(viewport)).toBe(root);
      expect(
        screen.queryByTestId(skeleton, { includeHiddenElements: true }),
      ).toBeNull();
      expect(f.queries.slice(beforeReturn)).toEqual([]);
      expect(overviewSceneReadiness).toHaveBeenCalledTimes(sceneReads);
      expect(overviewChartForegroundStamp).toHaveBeenCalledTimes(stampReads);
      expect(workouts).toHaveBeenCalledTimes(initialWorkouts);

      if (mode === 'committed-writer') {
        await act(async () => {
          scene = 'ready';
          active = 2;
          await f.repository.put('health_observation', {
            ...healthObservation(
              'previous-week',
              'heart_rate',
              '2026-11-20T09:00:00.000Z',
            ),
            ingestedAt: '2026-11-29T09:45:00.000Z',
            value: { kind: 'quantity', amount: 66, unit: 'count/min' },
          });
          notifyOverviewHeartRateImportCommitted();
        });
        const next = await screen.findByTestId(change);
        expect(next.props.accessibilityLabel).toContain('66 BPM');
        expect(next.props.accessibilityLabel).not.toBe(label);
        expect(reads()).toBe(admittedReads + 1);
      }
    } finally {
      await view?.unmount();
      appState.restore();
      f.close();
      jest.useRealTimers();
    }
  },
);
