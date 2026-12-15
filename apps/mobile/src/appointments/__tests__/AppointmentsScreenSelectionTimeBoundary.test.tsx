import { appointment, now } from '../testSupport/appointmentSelection';
import { act, render, screen } from '@testing-library/react-native';
import AppointmentsScreen from '../AppointmentsScreen';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(now);
});

afterEach(() => jest.useRealTimers());

test('moves the automatic selection when the current visit reaches its end', async () => {
  const current = {
    ...appointment('current', now - 60_000),
    endsAt: new Date(now + 5_000).toISOString(),
  };
  const store = createAppointmentStore([
    current,
    appointment('following', now + 60_000),
  ]);
  await render(<AppointmentsScreen repository={store.repository} />);

  await screen.findByTestId('appointment-select-current');
  expect(
    screen.getByTestId('appointment-select-current').props.accessibilityState
      .selected,
  ).toBe(true);
  expect(screen.getByTestId('appointment-next-visit-current')).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(4_999));
  expect(screen.getByTestId('appointment-next-visit-current')).toBeTruthy();
  expect(
    screen.getByTestId('appointment-select-current').props.accessibilityState
      .selected,
  ).toBe(true);

  await act(async () => jest.advanceTimersByTime(1));
  expect(screen.getByTestId('appointment-next-visit-following')).toBeTruthy();
  expect(screen.queryByTestId('appointment-next-visit-current')).toBeNull();
  expect(
    screen.getByTestId('appointment-select-current').props.accessibilityState
      .selected,
  ).toBe(false);
  expect(
    screen.getByTestId('appointment-select-following').props.accessibilityState
      .selected,
  ).toBe(true);
});
