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

test.each(['Steps import', 'retired writer without clear event'])(
  'revalidates the exact protected Steps facet on tab return after %s',
  async transition => {
    const f = await fixture();
    await saveOverviewMetricSelection(f.repository, ['sleep', 'steps']);
    const seed = await f.repository.get('health_observation', 'now');
    if (!seed) throw Error('Missing synthetic seed');
    const packet = (id: string, from: number, to: number, amount: number) => ({
      ...seed,
      id,
      concept: 'step_count' as const,
      effectiveAt: new Date(from).toISOString(),
      endedAt: new Date(to).toISOString(),
      value: { kind: 'quantity' as const, amount, unit: 'count' as const },
      provenance: {
        ...seed.provenance,
        sourceRecordIds: [id],
        source: {
          system: 'healthkit' as const,
          sourceName: 'Synthetic Watch',
          sourceIdentifier: 'synthetic-watch',
        },
      },
    });
    await f.repository.put(
      'health_observation',
      packet('original-steps', first - 180_000, first - 120_000, 5000),
    );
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
      await enter('overview');
      await waitFor(() => expect(summary('5,000')).toBeVisible());
      await enter('records');
      if (transition === 'Steps import') {
        const candidate = packet(
          'newly-imported-steps',
          first - 90_000,
          first - 30_000,
          4000,
        );
        const returned = await act(() =>
          commitObservedCommonPage({
            repository: f.repository,
            feature: 'steps',
            candidates: [candidate],
            deletedIds: new Set(),
            cursorToCommit: 'synthetic-new-steps-cursor',
            checkpointKey: 'synthetic-step-anchor',
            now: () => new Date(first).toISOString(),
            assertCurrent: () => {},
          }),
        );
        expect(returned).toEqual({ upserted: 1, deleted: 0 });
        const admitted = jest.fn();
        await f.read.readCommitted(
          new Date(first),
          new AbortController().signal,
          admitted,
        );
        expect(admitted.mock.calls[0][0].chart.metrics.steps.latest.value).toBe(
          9000,
        );
      } else {
        f.retire();
        await expect(
          f.read.readCommitted(
            new Date(first),
            new AbortController().signal,
            jest.fn(),
          ),
        ).rejects.toThrow('Protected Overview read unavailable.');
      }
      f.queries.length = 0;
      await enter('overview');
      await act(async () => jest.advanceTimersByTime(150));
      expect(Date.now()).toBeLessThan(first + 1000);
      if (transition === 'retired writer without clear event') {
        expect(screen.queryByLabelText(/^걸음수.*5,000/u)).toBeNull();
      } else {
        await waitFor(() => expect(summary('9,000')).toBeVisible());
        expect(summary('5,000')).toBeNull();
      }
      expect(
        f.queries.filter(sql => /quantity_sources|ranked_sleep/u.test(sql)),
      ).toHaveLength(0);
    } finally {
      await root.unmount();
      jest.useRealTimers();
      f.close();
    }
  },
);
