import { setOverviewRefocusReader } from '../test-support/overviewRefocusMocks';
import {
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
import { createAppointmentStore } from '../test-support/appointmentStore';

const chartQuery = (sql: string) => sql.includes('quantity_sources');

test('sibling tab return admits a now-current heart point without a write', async () => {
  const f = await fixture();
  const future = await f.repository.get('health_observation', 'future');
  if (!future || future.value.kind !== 'quantity')
    throw new Error('Missing synthetic future point');
  await f.repository.put('health_observation', {
    ...future,
    value: { ...future.value, amount: 88 },
  });
  setOverviewRefocusReader(f.read);
  const nativeWorkout = jest.mocked(readOverviewHeartWorkout);
  nativeWorkout.mockClear();
  jest.useFakeTimers();
  jest.setSystemTime(first);
  const appointments = createAppointmentStore();
  const view = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
    />,
  );
  try {
    const value = (text: RegExp) =>
      within(screen.getByTestId('overview-metric-heartRate')).queryByLabelText(
        text,
      );
    await fireEvent.press(await screen.findByTestId('navigation-tab-overview'));
    await waitFor(() => expect(value(/72/u)).toBeVisible());
    await fireEvent.press(await screen.findByTestId('navigation-tab-records'));
    await screen.findByTestId('records-title');
    expect(nativeWorkout).toHaveBeenCalledTimes(1);
    f.queries.length = 0;
    jest.setSystemTime(first + 6 * 60_000);
    await fireEvent.press(await screen.findByTestId('navigation-tab-overview'));
    await waitFor(() => expect(value(/80/u)).toBeVisible());
    expect(f.queries.filter(chartQuery)).toHaveLength(1);
    expect(nativeWorkout).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    jest.useRealTimers();
    f.close();
  }
});
