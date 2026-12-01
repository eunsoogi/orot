import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { Appointment } from '@orot/storage';
import App from '../App';
import { savedSource } from '../src/recording/recordingScreenSupport';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import { notifyLocalDataCleared } from '../src/storage/localDataClearEvents';

jest.mock('../src/healthkit/commonObservations/importLocal', () => ({
  importLocalCommonObservations: jest.fn(),
}));
jest.mock('../src/healthkit/bloodPressure/importLocal', () => ({
  importLocalBloodPressure: jest.fn(),
  listLocalBloodPressureObservations: jest.fn(),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('shows the next saved appointment without duplicating the records feed', async () => {
  const now = new Date();
  const appointment: Appointment = {
    id: 'next-visit',
    effectiveAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    recordedAt: now.toISOString(),
    ingestedAt: now.toISOString(),
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    status: 'scheduled',
    clinicLabel: '새봄의원',
  };
  const store = createAppointmentStore([appointment]);
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => [savedSource]}
    />,
  );
  await fireEvent.press(screen.getByTestId('navigation-tab-overview'));

  await waitFor(() =>
    expect(screen.getByTestId('overview-next-appointment')).toBeTruthy(),
  );
  expect(screen.getByTestId('overview-overview-sections')).toBeTruthy();
  expect(screen.getByTestId('overview-next-visit-panel')).toBeTruthy();
  expect(screen.queryByTestId('overview-recent-records-panel')).toBeNull();
  expect(screen.getAllByTestId('overview-prepare-visit')).toHaveLength(1);
  // This identity keeps the visible clinic line distinct from duplicate native text wrappers.
  expect(
    screen.getByTestId('overview-next-appointment-clinic'),
  ).toHaveTextContent('새봄의원');
  expect(screen.getByText('새봄의원')).toBeTruthy();
  expect(screen.queryByTestId('ai-feature-visit-questions')).toBeNull();
  expect(screen.queryByTestId('settings-open-provider')).toBeNull();
});

test('keeps an ongoing calendar appointment visible and shows its end time', async () => {
  const now = Date.now();
  const endsAt = new Date(now + 30 * 60_000).toISOString();
  const store = createAppointmentStore([
    {
      id: 'ongoing-visit',
      effectiveAt: new Date(now - 10 * 60_000).toISOString(),
      endsAt,
      recordedAt: new Date(now).toISOString(),
      ingestedAt: new Date(now).toISOString(),
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
      clinicLabel: '진행 중 진료',
    },
  ]);
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
    />,
  );
  await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
  expect(await screen.findByTestId('overview-next-appointment')).toBeTruthy();
  expect(screen.getByText('진행 중 진료')).toBeTruthy();
  const { formatTime } = require('../src/i18n');
  expect(screen.getByTestId('overview-next-appointment')).toHaveTextContent(
    new RegExp(formatTime(new Date(endsAt))),
  );
  expect(screen.queryByTestId('overview-empty-recordings')).toBeNull();
  store.list.mockRejectedValue(new Error('read failed after clear'));
  await act(async () => notifyLocalDataCleared());
  expect(screen.queryByTestId('overview-next-appointment')).toBeNull();
  const visit = within(screen.getByTestId('overview-next-visit-panel'));
  expect(visit.getByRole('alert')).toBeVisible();
  expect(visit.queryByRole('button', { name: '다시 시도' })).toBeNull();
});

test('recovers the appointment independently from recording load failure', async () => {
  const now = new Date();
  const store = createAppointmentStore([
    {
      id: 'next-visit',
      effectiveAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      recordedAt: now.toISOString(),
      ingestedAt: now.toISOString(),
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
      clinicLabel: '새봄의원',
    },
  ]);
  const loadAppointments = jest
    .fn()
    .mockRejectedValueOnce(new Error('Appointment load failed'))
    .mockResolvedValue(store.repository);
  const loadRecordings = jest
    .fn()
    .mockRejectedValue(new Error('Recording load failed'));

  await render(
    <App loadAppointments={loadAppointments} loadRecordings={loadRecordings} />,
  );
  await fireEvent.press(screen.getByTestId('navigation-tab-overview'));

  const visit = within(await screen.findByTestId('overview-next-visit-panel'));
  expect(await visit.findByRole('alert')).toBeVisible();
  expect(visit.queryByRole('button', { name: '다시 시도' })).toBeNull();
  expect(screen.queryByTestId('overview-recent-records-panel')).toBeNull();

  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await fireEvent.press(screen.getByTestId('navigation-tab-overview'));

  await waitFor(() => {
    expect(screen.getByText('새봄의원')).toBeTruthy();
  });
  expect(loadAppointments).toHaveBeenCalledTimes(2);
  expect(loadRecordings).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId('overview-recent-records-panel')).toBeNull();
});

test.each([false, true])(
  'keeps a settled next-visit slot while tab return refreshes in place (has visit: %s)',
  async hasVisit => {
    const now = Date.now();
    const visit: Appointment = {
      id: 'retained',
      effectiveAt: new Date(now + 86_400_000).toISOString(),
      recordedAt: new Date(now).toISOString(),
      ingestedAt: new Date(now).toISOString(),
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
      clinicLabel: '기존 진료',
    };
    const store = createAppointmentStore(hasVisit ? [visit] : []);
    const loadAppointments = async () => store.repository;
    const loadRecordings = async () => [];
    await render(<App {...{ loadAppointments, loadRecordings }} />);
    const settledSlot = hasVisit
      ? 'overview-next-appointment'
      : 'overview-open-schedule';
    await screen.findByTestId(settledSlot);
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    let deliver!: (value: Appointment[]) => void;
    const next = new Promise<Appointment[]>(resolve => {
      deliver = resolve;
    });
    store.list.mockReturnValue(next);
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    await waitFor(() => expect(store.list).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId(settledSlot)).toBeTruthy();
    expect(screen.queryByTestId('overview-appointment-loading')).toBeNull();
    await act(async () => deliver([{ ...visit, clinicLabel: '갱신 진료' }]));
    expect(
      screen.getByTestId('overview-next-appointment-clinic'),
    ).toHaveTextContent('갱신 진료');
    expect(screen.queryByTestId('overview-appointment-loading')).toBeNull();
  },
);
