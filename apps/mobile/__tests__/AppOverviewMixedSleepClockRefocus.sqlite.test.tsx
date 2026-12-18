import { setOverviewRefocusReader } from '../test-support/overviewRefocusMocks';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import App from '../App';
import { createAppointmentStore } from '../test-support/appointmentStore';
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { saveOverviewMetricSelection } from '../src/routes/overview/metricSelection';
import { syncHealthKitSleep } from '../src/healthkit/sleep/importer';
import {
  page,
  sample,
} from '../src/healthkit/sleep/testSupport/sleepImporterFixtures';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';

/** Mounted route: the only app-time boundary is Sleep. Withhold the unrelated
 * quantity lane to distinguish a delayed publication from a duplicate count. */
test.each([
  'sleep-body-mass',
  'mixed-only-sleep',
  'both-now-due',
  'heart-due-on-next-return',
] as const)(
  'a Sleep-only time change on sibling return does not depend on unrelated quantity work (%s)',
  async mode => {
    const f = await fixture();
    const selected: readonly ('sleep' | 'heartRate' | 'bodyMass')[] =
      mode !== 'sleep-body-mass'
        ? ['sleep', 'heartRate', 'bodyMass']
        : ['sleep', 'bodyMass'];
    await saveOverviewMetricSelection(f.repository, selected);
    const at = (minutes: number) =>
      new Date(first + minutes * 60000).toISOString();
    if (mode === 'sleep-body-mass' || mode === 'mixed-only-sleep') {
      // No Heart deadline or HealthKit change during this Sleep-only return.
      await f.repository.delete('health_observation', 'future');
    } else {
      const next = await f.repository.get('health_observation', 'future');
      if (!next || next.value.kind !== 'quantity')
        throw new Error('Missing synthetic future Heart point.');
      await f.repository.put('health_observation', {
        ...next,
        effectiveAt: at(mode === 'both-now-due' ? 5 : 130),
        value: { ...next.value, amount: 88 },
      });
    }
    await syncHealthKitSleep({
      repository: f.repository,
      healthKit: {
        querySampleChanges: async () =>
          page(
            [
              sample('synthetic-future-sleep', {
                startDate: at(1),
                endDate: at(121),
              }),
            ],
            'synthetic-unchanged-anchor',
          ),
      },
      now: () => at(0),
    });
    setOverviewRefocusReader(f.read);
    const nativeWorkout = jest.mocked(readOverviewHeartWorkout).mockClear();
    jest.useFakeTimers();
    jest.setSystemTime(first);
    const appointments = createAppointmentStore();
    const root = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    let release: (() => void) | undefined;
    try {
      const press = async (name: string) =>
        fireEvent.press(await screen.findByTestId('navigation-tab-' + name));
      const sleep = () =>
        within(screen.getByTestId('overview-metric-sleep')).queryByText(
          /2시간/u,
        );
      const heart = (value: RegExp) =>
        within(
          screen.getByTestId('overview-metric-heartRate'),
        ).queryByLabelText(value);
      const fullReads = () =>
        f.queries.filter(sql => sql.includes('quantity_sources'));
      const sleepReads = () =>
        f.queries.filter(sql => sql.includes('ranked_sleep'));
      const trace = () => ({
        quantity: fullReads().length,
        sleep: sleepReads().length,
        visible: !!sleep(),
      });
      await press('overview');
      await waitFor(() =>
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
      );
      expect(sleep()).toBeNull();
      if (mode !== 'sleep-body-mass')
        await waitFor(() => expect(heart(/72/u)).toBeVisible());
      const workoutAttempts = nativeWorkout.mock.calls.length;
      await press('records');
      await screen.findByTestId('records-title');
      f.queries.length = 0;
      jest.setSystemTime(first + 122 * 60000);
      release = f.holdChart();
      await press('overview');
      await waitFor(() => {
        expect(fullReads().length > 0 || !!sleep()).toBe(true);
      });
      if (mode !== 'sleep-body-mass') expect(heart(/72/u)).toBeVisible();
      expect(nativeWorkout).toHaveBeenCalledTimes(workoutAttempts);
      const observed = trace();
      release();
      release = undefined;
      await waitFor(() => expect(sleep()).toBeVisible());
      expect(observed).toEqual(
        mode === 'both-now-due'
          ? { quantity: 1, sleep: 1, visible: false }
          : { quantity: 0, sleep: 1, visible: true },
      );
      if (mode === 'both-now-due')
        await waitFor(() => expect(heart(/80/u)).toBeVisible());
      if (mode === 'heart-due-on-next-return') {
        expect(heart(/72/u)).toBeVisible();
        await press('records');
        await screen.findByTestId('records-title');
        f.queries.length = 0;
        jest.setSystemTime(first + 132 * 60000);
        await press('overview');
        await waitFor(() => expect(heart(/80/u)).toBeVisible());
        expect(fullReads()).toHaveLength(1);
        expect(nativeWorkout).toHaveBeenCalledTimes(workoutAttempts);
      }
    } finally {
      release?.();
      await root.unmount();
      jest.useRealTimers();
      f.close();
    }
  },
);
