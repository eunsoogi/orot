import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { Appointment } from '@orot/storage';
import AppointmentsScreen from '../AppointmentsScreen';
import { withAppointmentChangeEvents } from '../appointmentChangeEvents';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';

const now = Date.parse('2026-10-20T12:00:00Z');

function appointment(
  id: string,
  effectiveAt: number,
  status: Appointment['status'] = 'scheduled',
): Appointment {
  return {
    id,
    effectiveAt: new Date(effectiveAt).toISOString(),
    recordedAt: new Date(now).toISOString(),
    ingestedAt: new Date(now).toISOString(),
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    status,
    clinicLabel: id,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(now);
});

afterEach(() => jest.useRealTimers());

test('keeps a settled row on ordinary Back; a real commit can surface read failure and retry', async () => {
  const visit = appointment('retained', now + 60_000);
  const store = createAppointmentStore([visit]);
  const repository = withAppointmentChangeEvents(store.repository);
  let fail!: (error: Error) => void;
  const pending = new Promise<Appointment[]>((_, reject) => {
    fail = reject;
  });
  store.list.mockResolvedValueOnce([visit]).mockReturnValueOnce(pending);
  const rendered = await render(
    <AppointmentsScreen active repository={repository} />,
  );
  await screen.findByTestId('appointment-select-retained');
  await rendered.rerender(
    <AppointmentsScreen active={false} repository={repository} />,
  );
  await rendered.rerender(
    <AppointmentsScreen active repository={repository} />,
  );
  expect(store.list).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('appointments-loading')).toBeNull();
  expect(
    screen.getByTestId('appointment-select-retained').props.accessibilityState
      .selected,
  ).toBe(true);
  await act(async () => {
    await repository.update(visit.id, { clinicLabel: 'Updated' });
  });
  expect(screen.getByTestId('appointments-loading')).toBeTruthy();
  await act(async () => fail(new Error('temporary read failure')));
  expect(screen.queryByTestId('appointments-empty')).toBeNull();
  await fireEvent.press(screen.getByTestId('appointments-retry'));
  expect(store.list).toHaveBeenCalledTimes(3);
});

test('ignores a pending list after a local data clear', async () => {
  const visit = appointment('deleted', now + 60_000);
  const store = createAppointmentStore([visit]);
  const repository = withAppointmentChangeEvents(store.repository);
  let resolveOld!: (rows: Appointment[]) => void;
  const pending = new Promise<Appointment[]>(resolve => {
    resolveOld = resolve;
  });
  store.list
    .mockResolvedValueOnce([visit])
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([]);
  await render(<AppointmentsScreen active repository={repository} />);
  await screen.findByTestId('appointment-select-deleted');
  await act(async () => {
    await repository.update(visit.id, { clinicLabel: 'Pending' });
  });
  expect(screen.getByTestId('appointments-loading')).toBeTruthy();
  await act(async () => notifyLocalDataCleared());
  await screen.findByTestId('appointments-empty');
  await act(async () => resolveOld([visit]));
  expect(screen.queryByTestId('appointment-select-deleted')).toBeNull();
  expect(screen.getByTestId('appointments-empty')).toBeTruthy();
});

test('keeps the manual history choice on re-entry; only a true hidden commit changes the list', async () => {
  let appointments = [
    appointment('history', now - 60_000, 'cancelled'),
    appointment('next', now + 60_000),
    appointment('later', now + 2 * 60_000),
  ];
  const store = createAppointmentStore(appointments);
  const repository = withAppointmentChangeEvents(store.repository);
  store.list.mockImplementation(async () => [...appointments]);
  const rendered = await render(
    <AppointmentsScreen active={false} repository={repository} />,
  );
  expect(store.repository.list).not.toHaveBeenCalled();
  await rendered.rerender(
    <AppointmentsScreen active repository={repository} />,
  );
  const history = await screen.findByTestId('appointment-select-history');
  await fireEvent.press(history);
  expect(history.props.accessibilityState.selected).toBe(true);
  await rendered.rerender(
    <AppointmentsScreen active={false} repository={repository} />,
  );
  await rendered.rerender(
    <AppointmentsScreen active repository={repository} />,
  );
  expect(store.repository.list).toHaveBeenCalledTimes(1);
  expect(
    screen.getByTestId('appointment-select-history').props.accessibilityState
      .selected,
  ).toBe(true);
  await rendered.rerender(
    <AppointmentsScreen active={false} repository={repository} />,
  );
  appointments = appointments.filter(item => item.id !== 'history');
  await act(async () => {
    await repository.update('next', { clinicLabel: 'Changed' });
  });
  const foreign = withAppointmentChangeEvents(
    createAppointmentStore(appointments).repository,
  );
  await act(async () => {
    await foreign.update('next', { clinicLabel: 'Foreign owner' });
  });
  expect(store.repository.list).toHaveBeenCalledTimes(1);
  await rendered.rerender(
    <AppointmentsScreen active repository={repository} />,
  );
  await waitFor(() => expect(store.repository.list).toHaveBeenCalledTimes(2));
  expect(screen.queryByTestId('appointment-select-history')).toBeNull();
  expect(
    screen.getByTestId('appointment-select-next').props.accessibilityState
      .selected,
  ).toBe(true);
});

test.each(['matches', 'changed', 'cancelled'] as const)(
  'a reminder selects its original appointment only when the committed list %s',
  async scenario => {
    const start = now + 3_600_000;
    const target = appointment('reminder', start);
    const other = appointment('next', now + 60_000);
    const current =
      scenario === 'changed'
        ? appointment(target.id, start + 60_000, 'rescheduled')
        : scenario === 'cancelled'
          ? appointment(target.id, start, 'cancelled')
          : target;
    const store = createAppointmentStore([other, current]);
    await render(
      <AppointmentsScreen
        repository={store.repository}
        initialReminderTarget={{
          appointmentId: target.id,
          timeKey: `instant:${start}`,
        }}
      />,
    );

    const row = await screen.findByTestId('appointment-select-reminder');
    expect(row.props.accessibilityState.selected).toBe(scenario === 'matches');
    expect(
      screen.getByTestId('appointment-select-next').props.accessibilityState
        .selected,
    ).toBe(false);
    if (scenario === 'matches') {
      expect(screen.getByTestId('appointment-clinic-reminder')).toBeTruthy();
    } else {
      expect(screen.queryByTestId('appointment-clinic-reminder')).toBeNull();
      expect(screen.getByTestId('appointments-selection-prompt')).toBeTruthy();
      await fireEvent.press(row);
      expect(screen.getByTestId('appointment-clinic-reminder')).toBeTruthy();
    }
  },
);

test('declaring the app active preserves the selected visit without reloading', async () => {
  const visit = appointment('retained', now + 60_000);
  const store = createAppointmentStore([visit]);
  const listeners = new Set<Parameters<typeof AppState.addEventListener>[1]>();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, handler) => {
      if (event === 'change') listeners.add(handler);
      return {
        remove: () => {
          listeners.delete(handler);
        },
      };
    });

  try {
    await render(<AppointmentsScreen repository={store.repository} />);
    const selected = () =>
      screen.getByTestId('appointment-select-retained').props.accessibilityState
        .selected;
    expect(selected()).toBe(true);
    await act(async () => {
      for (const state of ['inactive', 'background', 'active'] as const)
        for (const listener of [...listeners]) listener(state);
    });
    expect(store.repository.list).toHaveBeenCalledTimes(1);
    expect(selected()).toBe(true);
  } finally {
    subscription.mockRestore();
  }
});
