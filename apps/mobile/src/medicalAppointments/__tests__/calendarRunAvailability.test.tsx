import { act, renderHook } from '@testing-library/react-native';
import type { CalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { calendarSyncState } from '../testSupport/MedicalAppointmentClassificationScreenTestFixtures';
import { medicalAppointmentCopy as copy } from '../copy.ko';
import { calendarCheckFailure } from '../classificationFailure';
import { useCalendarRunAvailability } from '../useCalendarRunAvailability';

const reloadNotice =
  '분류하는 동안 캘린더 일정이 바뀌었어요. 캘린더 다시 불러오기를 누른 뒤 다시 분류해 주세요.';

async function setup() {
  const refresh = jest.fn(async () => undefined);
  const hook = await renderHook(
    (sync: CalendarAutoSyncState) =>
      useCalendarRunAvailability({ ...sync, refresh }),
    { initialProps: calendarSyncState([]) },
  );
  return { hook, refresh };
}

/**
 * Notice priority on the classification screen: access the run saw lost,
 * then a shared read error, then access missing from the shared view, then
 * changed events. The Settings action is offered whenever the calendar is
 * unavailable, so the permission notice and the action agree.
 */
test('access lost in the run outranks a shared read error, with Settings', async () => {
  const { hook } = await setup();
  await act(async () => {
    hook.result.current.retireRun(calendarCheckFailure('access_lost'));
  });
  await hook.rerender({ ...calendarSyncState([]), error: true });
  expect(hook.result.current.unavailableMessage).toBe(
    copy.permissionUnavailable,
  );
  expect(hook.result.current.unavailable).toBe(true);
  expect(hook.result.current.revoked).toBe(true);
});

test('a shared read error alone shows the read error notice', async () => {
  const { hook } = await setup();
  await hook.rerender({ ...calendarSyncState([]), error: true });
  expect(hook.result.current.unavailableMessage).toBe(copy.calendarSyncError);
  expect(hook.result.current.unavailable).toBe(true);
});

test('lost access outranks changed events and hides the reload action', async () => {
  const { hook } = await setup();
  await act(async () => {
    hook.result.current.retireRun(calendarCheckFailure('changed'));
  });
  expect(hook.result.current.reloadRequired).toBe(true);
  expect(hook.result.current.unavailableMessage).toBe(reloadNotice);
  await act(async () => {
    hook.result.current.retireRun(calendarCheckFailure('access_lost'));
  });
  expect(hook.result.current.unavailableMessage).toBe(
    copy.permissionUnavailable,
  );
  expect(hook.result.current.reloadRequired).toBe(false);
});

test('reload uses the shared refresh and a settled read clears the notice', async () => {
  const { hook, refresh } = await setup();
  await act(async () => {
    hook.result.current.retireRun(calendarCheckFailure('changed'));
  });
  hook.result.current.reloadCalendar!();
  expect(refresh).toHaveBeenCalledTimes(1);
  await hook.rerender({
    ...calendarSyncState([]),
    updatedAt: '2035-01-01T00:05:00.000Z',
  });
  expect(hook.result.current.reloadRequired).toBe(false);
  expect(hook.result.current.unavailableMessage).toBe('');
});

test('a failed read is not retired; the run keeps its retry notice', async () => {
  const { hook } = await setup();
  let retired = true;
  await act(async () => {
    retired = hook.result.current.retireRun(
      calendarCheckFailure('read_failed'),
    );
  });
  expect(retired).toBe(false);
  expect(hook.result.current.unavailableMessage).toBe('');
});

test('repeated reload presses start one shared read until it settles', async () => {
  const { hook, refresh } = await setup();
  let release!: () => void;
  refresh.mockImplementationOnce(
    () =>
      new Promise<undefined>(resolve => (release = () => resolve(undefined))),
  );
  await act(async () => {
    hook.result.current.retireRun(calendarCheckFailure('changed'));
  });
  hook.result.current.reloadCalendar!();
  hook.result.current.reloadCalendar!();
  expect(refresh).toHaveBeenCalledTimes(1);
  await act(async () => release());
  hook.result.current.reloadCalendar!();
  expect(refresh).toHaveBeenCalledTimes(2);
});
