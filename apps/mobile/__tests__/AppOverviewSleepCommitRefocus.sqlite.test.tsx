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
import {
  first,
  fixture,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';
import { agentMemoryDatabaseFacade } from '../src/storage/agentMemoryDatabaseFacade';
import { captureOverviewSleepCommit } from '../src/routes/overview/overviewSleepCommits';
import { syncHealthKitSleep } from '../src/healthkit/sleep/importer';
import {
  page,
  sample,
} from '../src/healthkit/sleep/testSupport/sleepImporterFixtures';
import { createAppointmentStore } from '../test-support/appointmentStore';

it.each(['ordinary', 'new commit while reading'] as const)(
  'revisits after an owner-exact Sleep import without reading heart or workout: %s',
  async mode => {
    const f = await fixture();
    const owner = agentMemoryDatabaseFacade(f.database);
    const publisher = captureOverviewSleepCommit(() => owner);
    const nativeWorkout = jest.mocked(readOverviewHeartWorkout).mockClear();
    const appointments = createAppointmentStore();
    setOverviewRefocusReader(f.read);
    jest.useFakeTimers();
    jest.setSystemTime(first);
    const root = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    try {
      const sleep = () => within(screen.getByTestId('overview-metric-sleep'));
      const enter = async (tab: 'overview' | 'records') => {
        await fireEvent.press(
          await screen.findByTestId('navigation-tab-' + tab),
        );
      };
      await enter('overview');
      await waitFor(() =>
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
      );
      expect(sleep().queryByText(/2시간/u)).toBeNull();
      await enter('records');
      await screen.findByTestId('records-title');
      f.queries.length = 0;

      const append = (id: string, start: string, end: string) =>
        act(async () => {
          const row = sample(id, { startDate: start, endDate: end });
          await syncHealthKitSleep({
            repository: f.repository,
            healthKit: { querySampleChanges: async () => page([row], id) },
            now: () => new Date(first).toISOString(),
            onOverviewCommit: publisher,
          });
        });
      await append(
        'first',
        '2026-11-29T01:00:00.000Z',
        '2026-11-29T03:00:00.000Z',
      );
      if (mode === 'ordinary') {
        await enter('overview');
        await waitFor(() =>
          expect(sleep().queryByText(/2시간/u)).toBeVisible(),
        );
      } else {
        const pending = f.holdSleep();
        try {
          await enter('overview');
          await pending.started;
          await append(
            'second',
            '2026-11-29T03:00:00.000Z',
            '2026-11-29T04:00:00.000Z',
          );
          expect(sleep().queryByText(/2시간/u)).toBeNull();
        } finally {
          pending.release();
        }
        await waitFor(() =>
          expect(sleep().queryByText(/3시간/u)).toBeVisible(),
        );
        expect(sleep().queryByText(/2시간/u)).toBeNull();
      }

      expect(
        f.queries.filter(sql => sql.includes('quantity_sources')),
      ).toHaveLength(0);
      expect(f.queries.some(sql => sql.includes('ranked_sleep'))).toBe(true);
      expect(nativeWorkout).toHaveBeenCalledTimes(1);
    } finally {
      await root.unmount();
      jest.useRealTimers();
      f.close();
    }
  },
);
