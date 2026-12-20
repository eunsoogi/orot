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
import { captureOverviewStepsClock } from '../src/routes/overview/overviewStepsClock';
import { captureDisplayTransitions } from '../test-support/displayTransitions';
import { createAppointmentStore } from '../test-support/appointmentStore';
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { saveOverviewMetricSelection } from '../src/routes/overview/metricSelection';

test.each(['today', 'yesterday'] as const)(
  'settled Steps recomputes only on the exact %s clock boundary',
  async period => {
    const f = await fixture();
    await saveOverviewMetricSelection(f.repository, ['sleep', 'steps']);
    const seed = await f.repository.get('health_observation', 'now');
    if (!seed || seed.value.kind !== 'quantity')
      throw Error('Missing step seed');
    const day = 86_400_000;
    const pre = first - 120_000;
    const start = first + 5 * 60_000;
    const end = first + 7 * 60_000;
    const shift = period === 'yesterday' ? day : 0;
    for (const [id, from, to, amount] of [
      ['today', pre, first - 60_000, 5000],
      ['yesterday', pre - day, first - day - 60_000, 2000],
      ['timed', start - shift, end - shift, 4000],
    ] as const)
      await f.repository.put('health_observation', {
        ...seed,
        id,
        concept: 'step_count',
        effectiveAt: new Date(from).toISOString(),
        endedAt: new Date(to).toISOString(),
        value: { kind: 'quantity', amount, unit: 'count' },
        provenance: {
          ...seed.provenance,
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceName: 'Synthetic Watch',
            sourceIdentifier: 'synthetic-watch',
          },
        },
      });
    await f.database.transaction(async tx => {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      expect(await captureOverviewStepsClock(tx, new Date(first), zone)).toBe(
        start + 1,
      );
      expect(
        await captureOverviewStepsClock(tx, new Date(start + 1), zone),
      ).toBe(end);
    });
    setOverviewRefocusReader(f.read);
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
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-' + tab),
        );
        if (tab === 'records') await screen.findByTestId('records-title');
      };
      const summary = (amount: string) =>
        within(screen.getByTestId('overview-metric-steps')).queryByLabelText(
          new RegExp('^걸음수.*' + amount, 'u'),
        );
      const finding = () =>
        screen.queryByTestId('overview-recent-change-steps');
      const scopedReads = () =>
        f.queries.filter(sql => sql.includes('prior_overlap AS MATERIALIZED'));
      const unrelated = () =>
        f.queries.filter(
          sql =>
            sql.includes('quantity_sources') || sql.includes('ranked_sleep'),
        );
      const returnAt = async (time: number) => {
        await enter('records');
        jest.setSystemTime(time);
        f.queries.length = 0;
        await enter('overview');
      };
      await enter('overview');
      await waitFor(() => expect(summary('5,000')).toBeVisible());
      expect(finding()).toHaveTextContent(/3,000/u);
      await returnAt(start);
      expect(summary('5,000')).toBeVisible();
      expect(finding()).toHaveTextContent(/3,000/u);
      expect(scopedReads()).toHaveLength(0);
      expect(unrelated()).toHaveLength(0);

      jest.setSystemTime(start + 60_000);
      for (const phase of ['inactive', 'background', 'active'] as const)
        await act(async () => app.move(phase));
      expect(finding()).toHaveTextContent(/3,000/u);
      expect(scopedReads()).toHaveLength(0);
      await returnAt(start + 60_000);
      await waitFor(() => expect(finding()).toBeNull());
      expect(summary('5,000')).toBeVisible();
      expect(scopedReads()).toHaveLength(1);
      expect(unrelated()).toHaveLength(0);

      await returnAt(end);
      await waitFor(() => {
        expect(summary(period === 'today' ? '9,000' : '5,000')).toBeVisible();
        expect(finding()).toHaveTextContent(
          period === 'today' ? /7,000/u : /1,000/u,
        );
      });
      expect(scopedReads()).toHaveLength(1);
      expect(unrelated()).toHaveLength(0);
      await returnAt(end + 60_000);
      expect(scopedReads()).toHaveLength(0);
      expect(unrelated()).toHaveLength(0);
    } finally {
      await root.unmount();
      app.restore();
      jest.useRealTimers();
      f.close();
    }
  },
);
