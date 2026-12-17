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
import { createAppointmentStore } from '../test-support/appointmentStore';
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { saveOverviewMetricSelection } from '../src/routes/overview/metricSelection';
import { commitObservedCommonPage } from '../src/healthkit/commonObservations/commitObservedCommonPage';

import { applyBloodPressureChanges } from '../src/healthkit/bloodPressure/importChanges';
import { correlation } from '../src/healthkit/bloodPressure/testSupport';

test.each(['bodyMass', 'bloodPressure'] as const)(
  'one canonical %s insert refreshes only its owned facet; exact replay does not',
  async family => {
    const f = await fixture();
    await saveOverviewMetricSelection(f.repository, ['sleep', family]);
    const seed = await f.repository.get('health_observation', 'now');
    if (!seed) throw Error('Missing synthetic seed');
    const now = () => new Date(first).toISOString();
    const write = async (
      name: string,
      at: number,
      weight: number,
      systolic: number,
      diastolic: number,
      prior: string | null = null,
    ) => {
      const timestamp = new Date(at).toISOString();
      if (family === 'bloodPressure')
        return applyBloodPressureChanges(
          f.repository,
          {
            availability: 'available',
            status: 'completed',
            readAuthorization: 'notObservable',
            addedSamples: [correlation(name, systolic, diastolic, timestamp)],
            deletedSampleIds: [],
            cursor: name,
            hasMore: false,
          },
          prior,
          now,
        );
      return commitObservedCommonPage({
        repository: f.repository,
        feature: 'bodyMass',
        candidates: [
          {
            ...seed,
            id: name,
            concept: 'body_mass',
            effectiveAt: timestamp,
            value: { kind: 'quantity', amount: weight, unit: 'kg' },
          },
        ],
        deletedIds: new Set(),
        cursorToCommit: name,
        checkpointKey: 'synthetic-body-mass',
        now,
        assertCurrent() {},
      });
    };
    await write('old', first - 60000, 72, 120, 80);
    setOverviewRefocusReader(f.read);
    jest.useFakeTimers();
    jest.setSystemTime(first);
    const appointments = createAppointmentStore();
    const root = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    try {
      const enter = async (tab: 'records' | 'overview') => {
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-' + tab),
        );
        if (tab === 'records') await screen.findByTestId('records-title');
      };
      const value = (weight: number, systolic: number, diastolic: number) => {
        if (family === 'bloodPressure') {
          expect(
            screen.getByTestId('overview-blood-pressure-pair'),
          ).toHaveTextContent(new RegExp(systolic + '.*' + diastolic, 'u'));
        } else {
          expect(
            within(
              screen.getByTestId('overview-metric-bodyMass'),
            ).getAllByLabelText(new RegExp(String(weight), 'u'))[0],
          ).toBeVisible();
        }
      };
      const projectionReads = () =>
        f.queries.filter(sql =>
          family === 'bloodPressure'
            ? sql.includes("IN ('blood pressure systolic',") &&
              sql.includes('r.id AS id')
            : sql.includes('observations AS MATERIALIZED') &&
              sql.includes("IN ('body_mass', 'weight')"),
        );
      await enter('overview');
      await waitFor(() => value(72, 120, 80));
      await enter('records');
      expect(
        await act(() => write('new', first - 1000, 80, 151, 93, 'old')),
      ).toMatchObject({
        upserted: family === 'bloodPressure' ? 2 : 1,
        deleted: 0,
      });
      f.queries.length = 0;
      await enter('overview');
      await waitFor(() => value(80, 151, 93));
      expect(projectionReads()).toHaveLength(1);
      expect(
        f.queries.filter(sql =>
          /quantity_sources|ranked_sleep|prior_overlap AS MATERIALIZED/u.test(
            sql,
          ),
        ),
      ).toHaveLength(0);

      await enter('records');
      expect(
        await act(() => write('new', first - 1000, 80, 151, 93, 'new')),
      ).toMatchObject({ upserted: 0, deleted: 0 });
      f.queries.length = 0;
      await enter('overview');
      value(80, 151, 93);
      expect(projectionReads()).toHaveLength(0);
    } finally {
      await root.unmount();
      jest.useRealTimers();
      f.close();
    }
  },
);
