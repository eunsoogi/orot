import { AppState } from 'react-native';
import type { AppStateStatus } from 'react-native';
import { CalendarAutoSyncController } from '../calendarAutoSync';
import {
  bridge,
  event,
  fullAccess,
  waitForEvents,
} from '../testSupport/calendarAutoSyncFixtures';

describe('CalendarAutoSyncController foreground authority', () => {
  it('reads the full anniversary day once across same-day foreground returns', async () => {
    const original = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2034, 5, 1, 9));
    let onPhase: ((state: AppStateStatus) => void) | undefined;
    const subscribe = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        onPhase = listener;
        return { remove: jest.fn() } as never;
      });
    const sourceState = { access: 'fullAccess' as const, generation: 'same' };
    const anniversaryEvent = {
      ...event('anniversary'),
      effectiveAt: new Date(2035, 5, 1, 12).toISOString(),
      endsAt: new Date(2035, 5, 1, 13).toISOString(),
    };
    const listScheduleUpcomingEvents = jest.fn(
      async (fromInclusive: string, toExclusive: string) => ({
        ...fullAccess(
          ...[anniversaryEvent].filter(
            item =>
              item.effectiveAt >= fromInclusive &&
              item.effectiveAt < toExclusive,
          ),
        ),
        query: {
          fromInclusive,
          toExclusive,
          horizonYears: 1 as const,
          resultLimit: null,
          complete: true,
          omittedEventCount: 0,
        },
        sourceState,
      }),
    );
    const calendar = bridge({
      listScheduleUpcomingEvents,
      readEventSourceState: jest.fn().mockResolvedValue(sourceState),
    });
    const controller = new CalendarAutoSyncController(calendar.value);
    const returnToForeground = async () => {
      onPhase?.('background');
      onPhase?.('active');
      await jest.advanceTimersByTimeAsync(0);
    };

    try {
      await controller.start();
      expect(listScheduleUpcomingEvents).toHaveBeenLastCalledWith(
        new Date(2034, 5, 1).toISOString(),
        new Date(2035, 5, 2).toISOString(),
      );
      expect(controller.getSnapshot().events).toEqual([anniversaryEvent]);

      jest.setSystemTime(new Date(2034, 5, 1, 18));
      await returnToForeground();
      expect(listScheduleUpcomingEvents).toHaveBeenCalledTimes(1);
      expect(calendar.value.listUpcomingEvents).not.toHaveBeenCalled();
      expect(controller.getSnapshot().events).toEqual([anniversaryEvent]);

      jest.setSystemTime(new Date(2034, 5, 2, 9));
      await returnToForeground();
      expect(listScheduleUpcomingEvents).toHaveBeenCalledTimes(2);
      expect(listScheduleUpcomingEvents).toHaveBeenLastCalledWith(
        new Date(2034, 5, 2).toISOString(),
        new Date(2035, 5, 3).toISOString(),
      );
    } finally {
      controller.stop();
      subscribe.mockRestore();
      AppState.currentState = original;
      jest.useRealTimers();
    }
  });

  it('refreshes the one-year window after a local day change with the same EventKit generation', async () => {
    const original = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers();
    const beforeMidnight = new Date(2034, 5, 1, 23, 55);
    jest.setSystemTime(beforeMidnight);
    let onPhase: ((state: AppStateStatus) => void) | undefined;
    const subscribe = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        onPhase = listener;
        return { remove: jest.fn() } as never;
      });
    const sourceState = { access: 'fullAccess' as const, generation: 'same' };
    const query = {
      fromInclusive: beforeMidnight.toISOString(),
      toExclusive: new Date(2035, 5, 1, 23, 55).toISOString(),
      horizonYears: 1 as const,
      resultLimit: null,
      complete: true,
      omittedEventCount: 0,
    };
    const newlyCovered = {
      ...event('newly-covered'),
      effectiveAt: new Date(2035, 5, 2, 0, 1).toISOString(),
      endsAt: new Date(2035, 5, 2, 1, 0).toISOString(),
    };
    const listUpcomingEvents = jest
      .fn()
      .mockResolvedValueOnce({ ...fullAccess(), query, sourceState })
      .mockResolvedValueOnce({
        ...fullAccess(newlyCovered),
        query: {
          ...query,
          fromInclusive: new Date(2034, 5, 2, 0, 5).toISOString(),
          toExclusive: new Date(2035, 5, 2, 0, 5).toISOString(),
        },
        sourceState,
      });
    const controller = new CalendarAutoSyncController(
      bridge({
        listUpcomingEvents,
        readEventSourceState: jest.fn().mockResolvedValue(sourceState),
      }).value,
    );
    const eventLoop = async () => {
      onPhase?.('background');
      onPhase?.('active');
      await jest.advanceTimersByTimeAsync(0);
    };

    try {
      await controller.start();
      jest.setSystemTime(new Date(2034, 5, 1, 23, 59));
      await eventLoop();
      expect(listUpcomingEvents).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().events).toEqual([]);

      jest.setSystemTime(new Date(2034, 5, 2, 0, 5));
      await eventLoop();
      expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().events).toEqual([newlyCovered]);
      await eventLoop();
      expect(listUpcomingEvents).toHaveBeenCalledTimes(2);
    } finally {
      controller.stop();
      subscribe.mockRestore();
      AppState.currentState = original;
      jest.useRealTimers();
    }
  });

  it('an unchanged return reads nothing; EventKit changes refresh edits and clear revoked events', async () => {
    const original = AppState.currentState;
    AppState.currentState = 'active';
    let onPhase: ((state: AppStateStatus) => void) | undefined;
    const subscribe = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        onPhase = listener;
        return { remove: jest.fn() } as never;
      });
    const startup = { access: 'fullAccess' as const, generation: 'start' };
    const edited = { ...startup, generation: 'edited' };
    const readEventSourceState = jest.fn().mockResolvedValue(startup);
    const listUpcomingEvents = jest
      .fn()
      .mockResolvedValueOnce({
        ...fullAccess(event('startup')),
        sourceState: startup,
      })
      .mockResolvedValueOnce({
        ...fullAccess(event('edited')),
        sourceState: edited,
      })
      .mockResolvedValueOnce({ access: 'denied', events: [] });
    const calendar = bridge({ listUpcomingEvents, readEventSourceState });
    const controller = new CalendarAutoSyncController(calendar.value);
    const returnToForeground = () => {
      onPhase?.('background');
      onPhase?.('active');
    };

    try {
      await controller.start();
      const settled = controller.getSnapshot();
      const authority = settled.timelineAuthority!;
      const oldRead = authority.captureRead();
      returnToForeground();
      await Promise.resolve();
      // The settled view and its read authority stay; nothing is read. A
      // read captured before the pause is unfinished work and stays retired.
      expect(controller.getSnapshot()).toBe(settled);
      expect(authority.canRead()).toBe(true);
      expect(oldRead()).toBe(false);
      expect(readEventSourceState).not.toHaveBeenCalled();
      expect(listUpcomingEvents).toHaveBeenCalledTimes(1);

      const changed = waitForEvents(controller, 'edited');
      calendar.emitEventStoreChange();
      await changed;
      expect(listUpcomingEvents).toHaveBeenCalledTimes(2);

      calendar.emitEventStoreChange();
      await new Promise<void>(resolve => setImmediate(() => resolve()));
      expect(controller.getSnapshot()).toMatchObject({
        access: 'denied',
        events: [],
        query: null,
        loading: false,
      });
      expect(
        controller.getSnapshot().timelineAuthority?.getSnapshot(),
      ).toBeNull();
      expect(listUpcomingEvents).toHaveBeenCalledTimes(3);
      // With nothing shown under access, a return only probes the status;
      // a still-denied source reopens nothing and reads no payload.
      readEventSourceState.mockResolvedValue({ ...edited, access: 'denied' });
      returnToForeground();
      await new Promise<void>(resolve => setImmediate(() => resolve()));
      expect(controller.getSnapshot()).toMatchObject({
        access: 'denied',
        events: [],
        query: null,
      });
      expect(
        controller.getSnapshot().timelineAuthority?.getSnapshot(),
      ).toBeNull();
      expect(readEventSourceState).toHaveBeenCalledTimes(1);
      expect(listUpcomingEvents).toHaveBeenCalledTimes(3);
    } finally {
      controller.stop();
      subscribe.mockRestore();
      AppState.currentState = original;
    }
  });
});
