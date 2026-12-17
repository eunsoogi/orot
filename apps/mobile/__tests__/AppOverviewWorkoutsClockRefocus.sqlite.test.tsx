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

test.each(['retained sibling', 'fresh mount'] as const)(
  'canonical local duration advances on a Sleep+Workouts sibling return: %s',
  async mode => {
    const f = await fixture();
    await saveOverviewMetricSelection(f.repository, ['sleep', 'workouts']);
    const seed = await f.repository.get('health_observation', 'now');
    if (!seed || seed.value.kind !== 'quantity')
      throw Error('Missing synthetic seed');
    const old = '11111111-1111-4111-8111-111111111111';
    const futureId = '22222222-2222-4222-8222-222222222222';
    for (const [sourceId, at, amount, alias] of [
      [old, first - 3_600_000, 20, false],
      [futureId, first + 5 * 60_000, 35, false],
      [futureId, first + 5 * 60_000, 35, true],
    ] as const) {
      await f.repository.put('health_observation', {
        ...seed,
        id: alias ? 'synthetic-local-alias' : 'healthkit:workouts:' + sourceId,
        concept: 'workout_duration',
        effectiveAt: new Date(at).toISOString(),
        endedAt: new Date(at + 3_600_000).toISOString(),
        workout: { activityType: 37, activityName: 'running' },
        value: { kind: 'quantity', amount, unit: 'min' },
        provenance: {
          ...seed.provenance,
          sourceRecordIds: [sourceId],
          source: {
            system: 'healthkit',
            sourceName: 'Synthetic Watch',
            sourceIdentifier: 'synthetic-watch',
          },
        },
      });
    }
    setOverviewRefocusReader(f.read);
    jest.useFakeTimers();
    const later = first + 6 * 60_000;
    jest.setSystemTime(mode === 'fresh mount' ? later : first);
    const app = captureDisplayTransitions();
    const appointments = createAppointmentStore();
    const root = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    try {
      const metric = (value: RegExp) =>
        within(screen.getByTestId('overview-metric-workouts')).queryByText(
          value,
        );
      const oldValue = /20분/u;
      const newValue = /55분/u;
      const enter = async (tab: 'overview' | 'records') => {
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-' + tab),
        );
        if (tab === 'records') await screen.findByTestId('records-title');
      };
      const fullReads = () =>
        f.queries.filter(sql => sql.includes('quantity_sources'));
      const scopedReads = () =>
        f.queries.filter(
          sql =>
            sql.includes('observations AS MATERIALIZED') &&
            sql.includes(
              "AND lower(json_extract(r.payload_json, '$.concept')) = 'workout_duration'",
            ),
        );
      await enter('overview');
      if (mode === 'fresh mount') {
        await waitFor(() => expect(metric(newValue)).toBeVisible());
        return;
      }
      await waitFor(() => expect(metric(oldValue)).toBeVisible());
      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      expect(metric(oldValue)).toBeVisible();
      expect(fullReads()).toHaveLength(0);

      await enter('records');
      f.queries.length = 0;
      // The canonical exercise window excludes sessions starting at exactly now.
      jest.setSystemTime(first + 5 * 60_000);
      await enter('overview');
      expect(metric(oldValue)).toBeVisible();
      expect(scopedReads()).toHaveLength(0);
      expect(fullReads()).toHaveLength(0);

      jest.setSystemTime(later);
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(async () => app.move(phase));
        expect(metric(oldValue)).toBeVisible();
        expect(fullReads()).toHaveLength(0);
      }
      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      await waitFor(() => expect(metric(newValue)).toBeVisible());
      expect(scopedReads()).toHaveLength(1);
      expect(fullReads()).toHaveLength(0);
      expect(f.queries.some(sql => sql.includes('ranked_sleep'))).toBe(false);

      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      expect(metric(newValue)).toBeVisible();
      expect(scopedReads()).toHaveLength(0);
      expect(fullReads()).toHaveLength(0);
    } finally {
      await root.unmount();
      app.restore();
      jest.useRealTimers();
      f.close();
    }
  },
);
