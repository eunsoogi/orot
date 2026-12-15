import { act } from '@testing-library/react-native';
import { CalendarAutoSyncController } from '../calendarAutoSync';
import { event, bridge, repository } from './calendarLinkingTestFixtures';
import { ScheduleTimelineDataBoundary } from '../ScheduleTimelineDataBoundary';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { scheduleWeekIndex } from '../scheduleWeekLayout';
import { type ScheduleTimelineHostProps } from '../ScheduleTimelineBridge';
import { CalendarSelectionSummary } from '../CalendarSelectionSummary';
import { useCalendarLinking } from '../useCalendarLinking';
import type { CalendarRangeBridge, UpcomingCalendarEvents } from '../types';
export const date = '2035-12-31';
const initial = scheduleWeekIndex(date);
const occurrence = event('owned-row', date + 'T09:00:00Z');
export const target = {
  ...occurrence,
  calendarEventSnapshot: {
    ...occurrence.calendarEventSnapshot,
    title: 'Synthetic appointment',
  },
};
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export function syntheticOwner(name: string) {
  const hash = [...name].reduce(
    (sum, ch) => (sum * 33 + ch.charCodeAt(0)) % 4294967296,
    17,
  );
  return hash.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
}
export function fixture(extraEvents = false) {
  const notifications = new Set<() => void>();
  const addEventStoreListener = (listener: () => void) => {
    notifications.add(listener);
    return {
      remove: () => {
        notifications.delete(listener);
      },
    };
  };
  const matching = extraEvents
    ? [
        target,
        event('Another synthetic row', target.effectiveAt),
        event('Third synthetic row', target.effectiveAt),
      ]
    : [target];
  const retained = { access: 'fullAccess' as const, events: matching };
  const upcoming = jest.fn(
    async (): Promise<UpcomingCalendarEvents> => retained,
  );
  const findEvent = jest.fn(async () => ({
    access: 'fullAccess' as const,
    event: target,
  }));
  const query: NonNullable<
    CalendarRangeBridge['listScheduleEventsInRange']
  > = async (from, to, nativeOwner) => ({
    sourceReceipt:
      nativeOwner.slice(0, -12) +
      Math.abs(Date.parse(from)).toString(16).padStart(12, '0'),
    access: 'fullAccess',
    events:
      Date.parse(target.effectiveAt) >= Date.parse(from) &&
      Date.parse(target.effectiveAt) < Date.parse(to)
        ? matching
        : [],
    query: {
      fromInclusive: from,
      toExclusive: to,
      complete: true,
      omittedEventCount: 0,
      resultLimit: null,
    },
  });
  const calendarBridge = {
    ...bridge({
      listUpcomingEvents: upcoming,
      addEventStoreListener,
      findEvent,
    }),
    listEventsInRange: jest.fn(async () => ({
      access: 'denied' as const,
      events: [],
    })),
    areScheduleTimelineSourceReceiptsCurrent: jest.fn(
      async (
        _owner: string,
        _receipts: string[],
      ): Promise<boolean | 'denied'> => true,
    ),
    listScheduleEventsInRange: jest.fn(query),
  };
  const range = calendarBridge;
  const owner = new CalendarAutoSyncController(calendarBridge);
  const scope = { current: () => true, subscribe: () => () => undefined };
  // The Schedule boundary no longer takes a protection port. A lock event
  // fired here reaches no subscriber, and no protection sample exists.
  const nativeListeners = new Set<
    (event: ConversationExecutionEvent) => void
  >();
  const protectionProbe = jest.fn(async () => true);
  const repo = repository(async () => []);
  let native: ScheduleTimelineHostProps;
  const Host = (props: ScheduleTimelineHostProps) => {
    native = props;
    return null;
  };
  const Fixture = ({
    week = initial,
    active = true,
  }: {
    week?: number;
    active?: boolean;
  }) => {
    const calendar = useCalendarLinking(repo, calendarBridge);
    return (
      <>
        <ScheduleTimelineDataBoundary
          Host={Host}
          active={active}
          sync={owner.getSnapshot()}
          rangeBridge={range}
          routeScope={scope}
          linkedAppointment={calendar.nextVisitAppointment}
          snapshot={{
            initialWeek: initial,
            visibleWeek: week,
            focusedDate: date,
            todayDate: date,
            selectedEvent: calendar.selectedEvent,
            captions: {
              weekHeightBase: 92,
              captionHeight: 44,
              initialDensity: 0,
              rtl: false,
            },
          }}
          headerInset={44}
          bottomInset={8}
          trailingGutter={12}
          selectionDisabled={calendar.saving}
          onFocus={() => undefined}
          onSettled={() => undefined}
          onInteraction={() => undefined}
          onSelect={calendar.selectEvent}
        />
        <CalendarSelectionSummary
          calendar={calendar}
          showNextVisit={false}
          flat
        />
      </>
    );
  };
  return {
    Fixture,
    owner,
    retained,
    upcoming,
    range,
    repo,
    findEvent,
    query,
    native: () => native,
    protectionProbe,
    protectedData: (available: boolean) =>
      nativeListeners.forEach(notify =>
        notify({ kind: 'protectedData', available }),
      ),
    change: () => {
      for (const notify of [...notifications]) notify();
    },
  };
}

export async function startSettledTimeline(f: ReturnType<typeof fixture>) {
  await act(f.owner.start);
  await act(() => {
    const host = f.native();
    host.onSourceReady({
      sessionRevision: host.sessionRevision,
      sourceOwner: syntheticOwner('settled-source'),
    });
  });
}
