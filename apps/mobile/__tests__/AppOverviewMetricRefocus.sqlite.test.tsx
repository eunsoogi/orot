import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import App from '../App';
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';
import { notifyLocalSourceDeleted } from '../src/storage/localDataClearEvents';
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

const chartQuery = (sql: string) => sql.includes('quantity_sources');
test.each(['deleted', 'settled'] as const)(
  'root-tab return reloads only a committed invalidation: %s',
  async mode => {
    const f = await fixture();
    mockReader = f.read;
    const workout = jest.mocked(readOverviewHeartWorkout);
    workout.mockClear();
    const appointments = createAppointmentStore();
    jest.useFakeTimers();
    jest.setSystemTime(first);
    try {
      const view = await render(
        <App
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
        />,
      );
      const openOverview = async () => {
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-overview'),
        );
        await screen.findByTestId('overview-health-sections');
      };
      const openRecords = async () => {
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-records'),
        );
        await screen.findByTestId('records-title');
        expect(screen.queryByTestId('overview-health-sections')).toBeNull();
      };
      const edit = () => screen.getByTestId('overview-metrics-edit');
      const ordinaryValue = () =>
        within(
          screen.getByTestId('overview-metric-heartRate'),
        ).queryByLabelText(/72/u);
      await openOverview();
      await waitFor(() => expect(edit()).toBeEnabled());
      expect(ordinaryValue()).toBeVisible();
      expect(f.queries.filter(chartQuery).length).toBe(1);
      expect(workout).toHaveBeenCalledTimes(1);
      const [firstWorkout] = workout.mock.calls[0]!;
      await openRecords();
      if (mode === 'deleted')
        await act(async () => {
          await f.repository.delete('health_observation', 'now');
          notifyLocalSourceDeleted('local', new Set(['now']));
        });
      expect(firstWorkout.signal.aborted).toBe(mode === 'deleted');
      f.queries.length = 0;
      await openOverview();
      await waitFor(() => expect(edit()).toBeEnabled());
      if (mode === 'deleted') expect(ordinaryValue()).toBeNull();
      else expect(ordinaryValue()).toBeVisible();
      expect(workout).toHaveBeenCalledTimes(mode === 'deleted' ? 2 : 1);
      expect(f.queries.filter(chartQuery)).toHaveLength(+(mode === 'deleted'));
      if (mode === 'settled') {
        const charts = screen.getByTestId('overview-health-sections');
        await fireEvent.press(edit());
        await screen.findByTestId('overview-metric-selection-screen');
        await waitFor(() =>
          expect(screen.getByTestId('navigation-back')).toBeEnabled(),
        );
        await fireEvent.press(screen.getByTestId('navigation-back'));
        expect(await screen.findByTestId('overview-health-sections')).toBe(
          charts,
        );
        expect(ordinaryValue()).toBeVisible();
        expect(workout).toHaveBeenCalledTimes(1);
        expect(f.queries.filter(chartQuery)).toHaveLength(0);
      }
      await view.unmount();
    } finally {
      jest.useRealTimers();
      f.close();
    }
  },
);

test.each([
  'ordinary',
  'settles-while-covered',
  'locked',
  'deleted',
  'nested-route',
  'midnight',
  'zone',
] as const)('an already-running chart on covered root: %s', async mode => {
  const f = await fixture();
  const finish = f.holdChart();
  const settled = Promise.withResolvers<void>();
  mockReader = Object.assign(
    (...args: Parameters<typeof f.read>) =>
      f.read(...args).finally(() => settled.resolve()),
    f.read,
  );
  const workouts = jest.mocked(readOverviewHeartWorkout);
  workouts.mockClear();
  const appointments = createAppointmentStore();
  jest.useFakeTimers();
  const start = new Date(first);
  if (mode === 'midnight') start.setHours(23, 59, 0, 0);
  jest.setSystemTime(start);
  const zone = Intl.DateTimeFormat.prototype.resolvedOptions;
  let changedZone = false;
  const clock = jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) {
      const actual = zone.call(this);
      return changedZone ? { ...actual, timeZone: 'Asia/Tokyo' } : actual;
    });
  const view = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
    />,
  );
  try {
    await waitFor(() => expect(f.queries.filter(chartQuery).length).toBe(1));
    const producer = workouts.mock.calls[0]![0];
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    await screen.findByTestId('records-title');
    expect(producer.signal.aborted).toBe(false);
    if (mode === 'nested-route') {
      await fireEvent.press(
        screen.getByTestId('records-open-saved-recordings'),
      );
      await screen.findByTestId('saved-recordings-new');
      expect(producer.signal.aborted).toBe(true);
      await act(async () => finish());
      expect(screen.queryByLabelText(/72/u)).toBeNull();
      return;
    }
    if (mode === 'deleted') {
      await act(async () => {
        const deleted = f.repository.delete('health_observation', 'now');
        finish();
        await deleted;
        notifyLocalSourceDeleted('local', new Set(['now']));
      });
      expect(producer.signal.aborted).toBe(true);
    }
    if (mode === 'locked') {
      await act(async () => f.setProtection(false));
      expect(producer.signal.aborted).toBe(true);
    }
    if (mode === 'midnight') {
      const next = new Date(start);
      next.setHours(24, 0, 5, 0);
      jest.setSystemTime(next);
    }
    changedZone = mode === 'zone';
    if (mode === 'settles-while-covered') {
      // Finish the SQLite read before revealing Overview. Its ordinary result
      // must not escape the covered route or trigger a read while hidden.
      await act(async () => {
        finish();
        await settled.promise;
      });
      expect(f.queries.filter(chartQuery)).toHaveLength(1);
      expect(workouts).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByLabelText(/72/u, { includeHiddenElements: true }),
      ).toBeNull();
    }
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    await screen.findByTestId('overview-health-sections');
    if (mode === 'deleted') {
      expect(screen.queryByLabelText(/72/u)).toBeNull();
      await waitFor(() =>
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
      );
      expect(screen.queryByLabelText(/72/u)).toBeNull();
      expect(workouts).toHaveBeenCalledTimes(2);
      expect(f.queries.filter(chartQuery).length).toBe(2);
      return;
    }
    if (mode !== 'settles-while-covered') {
      expect(workouts).toHaveBeenCalledTimes(1);
      await act(async () => finish());
    }
    if (mode === 'midnight' || mode === 'zone') {
      await waitFor(() => expect(workouts).toHaveBeenCalledTimes(2));
      expect(producer.signal.aborted).toBe(true);
      await waitFor(() =>
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
      );
      expect(f.queries.filter(chartQuery).length).toBe(2);
      return;
    }
    if (mode === 'locked') {
      expect(screen.queryByLabelText(/72/u)).toBeNull();
      expect(workouts).toHaveBeenCalledTimes(1);
      return;
    }
    await waitFor(() =>
      expect(
        within(screen.getByTestId('overview-metric-heartRate')).getByLabelText(
          /72/u,
        ),
      ).toBeVisible(),
    );
    expect(f.queries.filter(chartQuery)).toHaveLength(
      mode === 'settles-while-covered' ? 2 : 1,
    );
  } finally {
    await act(async () => finish());
    await view.unmount();
    clock.mockRestore();
    jest.useRealTimers();
    f.close();
  }
});
