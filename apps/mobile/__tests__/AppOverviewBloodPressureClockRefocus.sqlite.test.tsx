import { setOverviewRefocusReader } from '../test-support/overviewRefocusMocks';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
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
  'same-sensor paired blood pressure advances on a Sleep+BP sibling return: %s',
  async mode => {
    const f = await fixture();
    await saveOverviewMetricSelection(f.repository, ['sleep', 'bloodPressure']);
    const seed = await f.repository.get('health_observation', 'now');
    if (!seed || seed.value.kind !== 'quantity')
      throw Error('Missing synthetic seed');
    for (const [key, at, systolic, diastolic] of [
      ['old', first - 3_600_000, 120, 80],
      ['future', first + 5 * 60_000, 151, 93],
    ] as const) {
      for (const [component, amount] of [
        ['systolic', systolic],
        ['diastolic', diastolic],
      ] as const) {
        const id = `${key}-${component}`;
        await f.repository.put('health_observation', {
          ...seed,
          id,
          concept: 'blood pressure ' + component,
          effectiveAt: new Date(at).toISOString(),
          value: { kind: 'quantity', amount, unit: 'mmHg' },
          provenance: {
            ...seed.provenance,
            sourceRecordIds: [key, id],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'synthetic.cuff.a',
              productType: 'SyntheticCuff1',
              sourceName: 'Synthetic Cuff A',
            },
          },
        });
      }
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
      const pair = () => screen.queryByTestId('overview-blood-pressure-pair');
      const enter = async (tab: 'overview' | 'records') => {
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-' + tab),
        );
        if (tab === 'records') await screen.findByTestId('records-title');
      };
      const fullReads = () =>
        f.queries.filter(sql => sql.includes('quantity_sources'));
      const pressureReads = () =>
        f.queries.filter(
          sql =>
            sql.includes("IN ('blood pressure systolic',") &&
            sql.includes('r.id AS id'),
        );
      await enter('overview');
      if (mode === 'fresh mount') {
        await waitFor(() => expect(pair()).toHaveTextContent(/151.*93/u));
        return;
      }
      await waitFor(() => expect(pair()).toHaveTextContent(/120.*80/u));
      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      expect(pair()).toHaveTextContent(/120.*80/u);
      expect(fullReads()).toHaveLength(0);

      await enter('records');
      f.queries.length = 0;
      // The canonical pressure window excludes measurements at exactly now.
      jest.setSystemTime(first + 5 * 60_000);
      await enter('overview');
      expect(pair()).toHaveTextContent(/120.*80/u);
      expect(pressureReads()).toHaveLength(0);
      expect(fullReads()).toHaveLength(0);

      jest.setSystemTime(later);
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(async () => app.move(phase));
        expect(pair()).toHaveTextContent(/120.*80/u);
        expect(fullReads()).toHaveLength(0);
      }
      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      await waitFor(() => expect(pair()).toHaveTextContent(/151.*93/u));
      expect(pressureReads()).toHaveLength(1);
      expect(fullReads()).toHaveLength(0);
      expect(f.queries.some(sql => sql.includes('ranked_sleep'))).toBe(false);

      await enter('records');
      f.queries.length = 0;
      await enter('overview');
      expect(pair()).toHaveTextContent(/151.*93/u);
      expect(pressureReads()).toHaveLength(0);
      expect(fullReads()).toHaveLength(0);
    } finally {
      await root.unmount();
      app.restore();
      jest.useRealTimers();
      f.close();
    }
  },
);
