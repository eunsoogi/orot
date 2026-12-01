import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { act, renderHook } from '@testing-library/react-native';
import type { Appointment } from '@orot/storage';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { useAppOverviewData } from '../useAppOverviewData';
import { useAppRootTab } from '../useAppRootTab';
import { useOverviewActivity } from '../useOverviewActivity';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  createAppointmentReminderRuntime,
  defaultReminderAppointmentLoader,
} from '../../appointmentReminders/AppointmentReminderContext';

jest.mock(
  '../../appointmentReminders/appointmentReminderDefaultLoader',
  () => ({
    defaultReminderAppointmentLoader: jest.fn(),
  }),
);

const origin = Date.parse('2026-10-20T12:00:00+09:00');
const appointment: Appointment = {
  id: 'ongoing',
  effectiveAt: new Date(origin - 60_000).toISOString(),
  endsAt: new Date(origin + 45_000).toISOString(),
  status: 'scheduled',
  recordedAt: new Date(origin).toISOString(),
  ingestedAt: new Date(origin).toISOString(),
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(origin);
});

afterEach(() => jest.useRealTimers());

test('the same settled next visit needs no local reread after a root Settings tab round trip', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const store = createAppointmentStore([appointment]);
  jest
    .mocked(defaultReminderAppointmentLoader)
    .mockResolvedValue(store.repository);
  const runtime = createAppointmentReminderRuntime(
    defaultReminderAppointmentLoader,
  );
  const loadRecordings = async () => [];
  const { result } = await renderHook(() => {
    const tab = useAppRootTab();
    const active = useOverviewActivity(controller, tab.activeTab);
    const overview = useAppOverviewData(
      runtime.load,
      loadRecordings,
      active.overview,
      false,
      false,
    );
    return { tab, overview };
  });
  expect(result.current.overview.nextAppointment?.id).toBe(appointment.id);
  expect(store.repository.list).toHaveBeenCalledTimes(1);
  await act(async () => result.current.tab.selectActiveTab('settings'));
  await act(async () => result.current.tab.selectActiveTab('overview'));
  expect(result.current.overview.appointmentState).toBe('ready');
  expect(result.current.overview.nextAppointment?.id).toBe(appointment.id);
  expect(store.repository.list).toHaveBeenCalledTimes(1);
  await act(async () => jest.advanceTimersByTime(45_000));
  expect(result.current.overview.nextAppointment).toBeNull();
  expect(store.repository.list).toHaveBeenCalledTimes(1);
});

test('canonical empty and populated visits follow committed edits, cancel, clear, and explicit refresh', async () => {
  const store = createAppointmentStore([]);
  jest
    .mocked(defaultReminderAppointmentLoader)
    .mockResolvedValue(store.repository);
  const runtime = createAppointmentReminderRuntime(
    defaultReminderAppointmentLoader,
  );
  const writer = await runtime.load();
  const loadRecordings = async () => [];
  const { result, rerender } = await renderHook(
    ({ active }: { active: boolean }) =>
      useAppOverviewData(runtime.load, loadRecordings, active, false, false),
    { initialProps: { active: true } },
  );
  expect(result.current.appointmentState).toBe('ready');
  expect(result.current.nextAppointment).toBeNull();
  await rerender({ active: false });
  await rerender({ active: true });
  expect(store.repository.list).toHaveBeenCalledTimes(1);

  const future = new Date(origin + 90_000).toISOString();
  await act(async () => {
    await writer.create({
      effectiveAt: future,
      clinicLabel: 'Synthetic clinic',
    });
  });
  const id = result.current.nextAppointment?.id;
  expect(id).toBeDefined();
  const updated = new Date(origin + 120_000).toISOString();
  await act(async () => {
    await writer.update(id!, { effectiveAt: updated });
  });
  expect(result.current.nextAppointment?.effectiveAt).toBe(updated);
  const observed = store.repository.list.mock.calls.length;
  await rerender({ active: false });
  await act(async () => {
    await writer.cancel(id!);
  });
  expect(result.current.nextAppointment).toBeNull();
  expect(store.repository.list).toHaveBeenCalledTimes(observed);
  await rerender({ active: true });
  expect(result.current.appointmentState).toBe('ready');
  expect(result.current.nextAppointment).toBeNull();
  expect(store.repository.list).toHaveBeenCalledTimes(observed + 1);

  await act(async () => notifyLocalDataCleared());
  expect(store.repository.list).toHaveBeenCalledTimes(observed + 2);
  await act(async () => result.current.refreshAppointments());
  expect(store.repository.list).toHaveBeenCalledTimes(observed + 3);
});

test('a new loader is cold and cannot paint a previous owner’s appointment on failure', async () => {
  const first = createAppointmentStore([appointment]);
  const loadFirst = async () => first.repository;
  let refuse!: () => void;
  const loadOther = jest.fn(
    () =>
      new Promise<typeof first.repository>((_resolve, reject) => {
        refuse = () =>
          reject(new Error('Synthetic different owner unavailable'));
      }),
  );
  const recordings = async () => [];
  const { result, rerender } = await renderHook(
    (load: typeof loadFirst) => useAppOverviewData(load, recordings),
    { initialProps: loadFirst },
  );
  expect(result.current.nextAppointment?.id).toBe(appointment.id);
  await rerender(loadOther);
  expect(result.current.appointmentState).toBe('loading');
  expect(result.current.nextAppointment).toBeNull();
  await act(async () => refuse());
  expect(result.current.appointmentState).toBe('failed');
  expect(result.current.nextAppointment).toBeNull();
});
