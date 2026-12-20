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
import { projectOverviewMetricSnapshot } from '../src/routes/overview/metricLoader';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';

test.each(['retained sibling', 'fresh mount'] as const)(
  'BodyMass future point admission in Sleep+BodyMass: %s',
  async mode => {
    const f = await fixture();
    await saveOverviewMetricSelection(f.repository, ['sleep', 'bodyMass']);
    const seed = await f.repository.get('health_observation', 'now');
    if (!seed || seed.value.kind !== 'quantity')
      throw new Error('Missing synthetic point seed');
    for (const [id, at, amount] of [
      ['weight-before', first - 3_600_000, 72],
      ['weight-future', first + 5 * 60_000, 80],
    ] as const)
      await f.repository.put('health_observation', {
        ...seed,
        id,
        concept: id === 'weight-future' ? 'weight' : 'body_mass',
        effectiveAt: new Date(at).toISOString(),
        value: { ...seed.value, amount, unit: 'kg' },
      });
    setOverviewRefocusReader(f.read);
    const nativeWorkout = jest.mocked(readOverviewHeartWorkout).mockClear();
    jest.useFakeTimers();
    jest.setSystemTime(mode === 'fresh mount' ? first + 6 * 60_000 : first);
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
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-' + tab),
        );
        if (tab === 'records') await screen.findByTestId('records-title');
      };
      const value = (text: RegExp) =>
        within(
          screen.getByTestId('overview-metric-bodyMass'),
        ).queryAllByLabelText(text)[0] ?? null;
      const chartReads = () =>
        f.queries.filter(sql => sql.includes('quantity_sources'));
      const bodyMassReads = () =>
        f.queries.filter(
          sql =>
            sql.includes('observations AS MATERIALIZED') &&
            sql.includes("IN ('body_mass', 'weight')"),
        );
      const sleepReads = () =>
        f.queries.filter(sql => sql.includes('ranked_sleep'));
      await enter('overview');
      await waitFor(() =>
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
      );
      if (mode === 'fresh mount') {
        await waitFor(() => expect(value(/80/u)).toBeVisible());
        expect(value(/72/u)).toBeNull();
        return;
      }
      expect(value(/72/u)).toBeVisible();
      const initialWorkoutAttempts = nativeWorkout.mock.calls.length;

      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      expect(value(/72/u)).toBeVisible();
      expect(sleepReads()).toHaveLength(0);
      expect(chartReads()).toHaveLength(0);

      jest.setSystemTime(first + 6 * 60_000);
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(async () => app.move(phase));
        expect(value(/72/u)).toBeVisible();
        expect(sleepReads()).toHaveLength(0);
        expect(chartReads()).toHaveLength(0);
      }
      await enter('records');
      await enter('overview');
      await waitFor(() => expect(value(/80/u)).toBeVisible());
      expect(bodyMassReads()).toHaveLength(1);
      expect(chartReads()).toHaveLength(0);
      expect(sleepReads()).toHaveLength(0);
      expect(nativeWorkout).toHaveBeenCalledTimes(initialWorkoutAttempts);

      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      expect(value(/80/u)).toBeVisible();
      expect(sleepReads()).toHaveLength(0);
      expect(chartReads()).toHaveLength(0);
    } finally {
      await root.unmount();
      app.restore();
      jest.useRealTimers();
      f.close();
    }
  },
);

test('BodyMass chart facet matches the stock daily chart, sensor labels and comparison', async () => {
  const f = await fixture();
  try {
    const seed = await f.repository.get('health_observation', 'now');
    const source = seed?.provenance.source;
    if (
      !seed ||
      seed.value.kind !== 'quantity' ||
      source?.system !== 'healthkit'
    )
      throw new Error('Missing synthetic HealthKit point seed');
    for (const [id, daysAgo, amount, sensor] of [
      ['prior-scale', 8, 69, 'Scale A'],
      ['recent-scale', 3, 71, 'Scale A'],
      ['competing-scale', 3, 67, 'Scale B'],
      ['current-scale', 0, 73, 'Scale A'],
    ] as const)
      await f.repository.put('health_observation', {
        ...seed,
        id,
        concept: 'body_mass',
        effectiveAt: new Date(
          first - (daysAgo * 24 + 1) * 3_600_000,
        ).toISOString(),
        value: { ...seed.value, amount, unit: 'kg' },
        provenance: {
          ...seed.provenance,
          source: {
            ...source,
            sourceIdentifier: sensor,
            sourceName: sensor,
          },
        },
      });
    await f.database.transaction(async tx => {
      const now = new Date(first);
      const stock = await projectOverviewMetricSnapshot(
        tx,
        now,
        ['bodyMass'],
        undefined,
        'overview-display',
      );
      const only = await projectOverviewMetricSnapshot(
        tx,
        now,
        ['bodyMass'],
        undefined,
        'overview-display',
        'bodyMass',
      );
      expect(stock.metrics.bodyMass?.latest.value).toBe(73);
      expect(stock.metrics.bodyMass?.source).toContain('Scale A');
      expect(stock.metrics.bodyMass?.comparison).not.toBeNull();
      expect(only.metrics).toEqual({ bodyMass: stock.metrics.bodyMass });
    });
  } finally {
    f.close();
  }
});
