import { setOverviewRefocusReader } from '../test-support/overviewRefocusMocks';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import App from '../App';
import { captureDisplayTransitions } from '../test-support/displayTransitions';
import { createAppointmentStore } from '../test-support/appointmentStore';
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { saveOverviewMetricSelection } from '../src/routes/overview/metricSelection';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';
import { syncHealthKitSleep } from '../src/healthkit/sleep/importer';
import {
  page,
  sample,
} from '../src/healthkit/sleep/testSupport/sleepImporterFixtures';

test('Sleep and BodyMass keeps settled widgets until a true sibling return admits a newly elapsed Sleep interval', async () => {
  const f = await fixture();
  await saveOverviewMetricSelection(f.repository, ['sleep', 'bodyMass']);
  const start = new Date(first + 60_000).toISOString();
  const end = new Date(first + 121 * 60_000).toISOString();
  await syncHealthKitSleep({
    repository: f.repository,
    healthKit: {
      querySampleChanges: async () =>
        page(
          [sample('future-sleep', { startDate: start, endDate: end })],
          'future-sleep',
        ),
    },
    now: () => new Date(first).toISOString(),
  });
  setOverviewRefocusReader(f.read);
  const nativeWorkout = jest.mocked(readOverviewHeartWorkout).mockClear();
  jest.useFakeTimers();
  jest.setSystemTime(first);
  const app = captureDisplayTransitions();
  const appointments = createAppointmentStore();
  const root = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
    />,
  );
  try {
    const enter = async (tab: 'overview' | 'records') => {
      await fireEvent.press(await screen.findByTestId('navigation-tab-' + tab));
      if (tab === 'records') await screen.findByTestId('records-title');
    };
    const value = () =>
      within(screen.getByTestId('overview-metric-sleep')).queryByText(/2시간/u);
    const chartReads = () =>
      f.queries.filter(sql => sql.includes('quantity_sources'));
    const sleepReads = () =>
      f.queries.filter(sql => sql.includes('ranked_sleep'));
    await enter('overview');
    await waitFor(() =>
      expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
    );
    expect(value()).toBeNull();
    const initialWorkoutAttempts = nativeWorkout.mock.calls.length;

    await enter('records');
    f.queries.length = 0;
    await enter('overview');
    expect(value()).toBeNull();
    expect(sleepReads()).toHaveLength(0);
    expect(chartReads()).toHaveLength(0);

    jest.setSystemTime(first + 122 * 60_000);
    for (const phase of ['inactive', 'background', 'active'] as const) {
      await act(async () => app.move(phase));
      expect(value()).toBeNull();
      expect(sleepReads()).toHaveLength(0);
      expect(chartReads()).toHaveLength(0);
    }
    await enter('records');
    await enter('overview');
    await waitFor(() => expect(value()).toBeVisible());
    expect(sleepReads()).toHaveLength(1);
    expect(chartReads()).toHaveLength(0);
    expect(nativeWorkout).toHaveBeenCalledTimes(initialWorkoutAttempts);

    await enter('records');
    f.queries.length = 0;
    await enter('overview');
    expect(value()).toBeVisible();
    expect(sleepReads()).toHaveLength(0);
    expect(chartReads()).toHaveLength(0);
  } finally {
    await root.unmount();
    app.restore();
    jest.useRealTimers();
    f.close();
  }
});
