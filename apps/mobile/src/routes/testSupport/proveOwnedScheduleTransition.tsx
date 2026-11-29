import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactElement, ComponentProps } from 'react';
import { eventKitCalendarBridge } from '../../calendar/calendarBridge';
import type { CalendarAutoSyncController } from '../../calendar/calendarAutoSync';
import { event } from '../../calendar/calendarLinkingTestFixtures';
import { calendarEventDayRange } from '../../calendar/calendarMonth';
import type { createScheduleTimelineReactHost } from '../../calendar/createScheduleTimelineReactHost';
import * as executionNative from '../../ragConversation/conversationExecutionNative';

type HostProps = ComponentProps<
  Parameters<typeof createScheduleTimelineReactHost>[0]
>;
export async function proveOwnedScheduleTransition(
  f: {
    controller: CalendarAutoSyncController;
    frame: () => ReactElement;
    setCurrent: (state: boolean) => void;
  },
  host: () => HostProps,
) {
  const fixtureEvent = event(
    'synthetic-schedule-row',
    new Date().toISOString(),
  );
  const date = calendarEventDayRange(fixtureEvent)!.startDay;
  let resolveOld!: (value: boolean) => void;
  const probe = jest
    .fn(async () => true)
    .mockImplementationOnce(
      () =>
        new Promise<boolean>(resolve => {
          resolveOld = resolve;
        }),
    );
  jest.spyOn(executionNative, 'conversationExecutionNative').mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => true,
    isActive: async () => true,
    end: () => undefined,
    protectedDataAvailable: probe,
    subscribe: () => () => undefined,
  });
  const ranges = jest.mocked(eventKitCalendarBridge.listScheduleEventsInRange!);
  ranges.mockImplementation(async (fromInclusive, toExclusive) => ({
    access: 'fullAccess',
    events:
      Date.parse(fromInclusive) <= Date.parse(fixtureEvent.effectiveAt) &&
      Date.parse(fixtureEvent.effectiveAt) < Date.parse(toExclusive)
        ? [fixtureEvent]
        : [],
    sourceReceipt:
      '00000000-0000-4000-8000-' +
      Math.abs(Date.parse(fromInclusive)).toString(16).padStart(12, '0'),
    query: {
      fromInclusive,
      toExclusive,
      complete: true,
      omittedEventCount: 0,
      resultLimit: null,
    },
  }));
  await act(f.controller.start);
  f.setCurrent(false);
  const view = await render(f.frame());
  await fireEvent(view.getByTestId('schedule-pinned-header'), 'layout', {
    nativeEvent: { layout: { width: 390, height: 140, x: 0, y: 0 } },
  });
  expect(probe).not.toHaveBeenCalled();
  const announce = (sourceOwner: string) =>
    host().onSourceReady?.({
      nativeEvent: { sessionRevision: host().sessionRevision, sourceOwner },
    } as Parameters<NonNullable<HostProps['onSourceReady']>>[0]);
  await act(() => {
    f.setCurrent(true);
    f.setCurrent(true);
  });
  expect(probe).toHaveBeenCalledTimes(1);
  await act(() => announce('00000000-0000-4000-8000-000000000001'));
  expect(ranges).not.toHaveBeenCalled();
  await act(() => {
    f.setCurrent(false);
    f.setCurrent(true);
  });
  expect(probe).toHaveBeenCalledTimes(2);
  await act(() => announce('00000000-0000-4000-8000-000000000002'));
  await waitFor(() =>
    expect(host().presentation).toContain('synthetic-schedule-row'),
  );
  expect(ranges).toHaveBeenCalledTimes(3);
  expect(
    ranges.mock.calls.every(
      ([, , token]) => token === '00000000-0000-4000-8000-000000000002',
    ),
  ).toBe(true);
  await act(() => resolveOld(true));
  expect(ranges).toHaveBeenCalledTimes(3);
  const { revision } = JSON.parse(host().presentation);
  await act(() =>
    host().onEventPress?.({
      nativeEvent: { revision, date, token: '1' },
    } as Parameters<NonNullable<HostProps['onEventPress']>>[0]),
  );
  expect(view.getByTestId('schedule-event-sheet')).toBeVisible();
  await view.unmount();
  f.controller.stop();
}
