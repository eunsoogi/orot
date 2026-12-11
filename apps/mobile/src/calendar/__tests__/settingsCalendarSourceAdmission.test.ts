import { CalendarAutoSyncController } from '../calendarAutoSync';
import { createSettingsCalendarSync } from '../settingsCalendarSync';
import {
  bridge,
  deferred,
  event,
  fullAccess,
} from '../testSupport/calendarAutoSyncFixtures';
import type { UpcomingCalendarEvents } from '../types';

const waiting = { access: 'notDetermined' as const, events: [] };

test.each(['changed', 'revoked', 'unstable'] as const)(
  'Settings checks the native source before publishing a held granted result: %s',
  async scenario => {
    const stale = event('stale-private');
    const replacement = event('current');
    const initialRead = deferred<UpcomingCalendarEvents>();
    const dispatched = deferred<void>();
    const readSource = jest
      .fn()
      .mockResolvedValueOnce({
        access: scenario === 'revoked' ? 'denied' : 'fullAccess',
        generation: 'after',
      })
      .mockResolvedValue({
        access: 'fullAccess',
        generation: scenario === 'unstable' ? 'later' : 'after',
      });
    const listUpcomingEvents = jest
      .fn()
      .mockResolvedValueOnce(waiting)
      .mockImplementationOnce(() => {
        dispatched.resolve();
        return initialRead.promise;
      })
      .mockResolvedValue({
        ...fullAccess(replacement),
        sourceState: { access: 'fullAccess', generation: 'after' },
      });
    const calendar = bridge({
      listUpcomingEvents,
      requestEventAccess: async () => 'fullAccess',
      readEventSourceState: readSource,
    });
    const controller = new CalendarAutoSyncController(calendar.value);
    try {
      await controller.start();
      const observed: string[] = [];
      controller.subscribe(() =>
        observed.push(
          ...controller
            .getSnapshot()
            .events.map(item => item.calendarEventIdentifier),
        ),
      );
      const sync = createSettingsCalendarSync(controller);
      const pending = sync({ ready: async () => true, isCurrent: () => true });
      await dispatched.promise;
      calendar.emitEventStoreChange();
      initialRead.resolve({
        ...fullAccess(stale),
        sourceState: { access: 'fullAccess', generation: 'before' },
      });
      await pending;
      expect(observed).not.toContain('stale-private');
      expect(listUpcomingEvents).toHaveBeenCalledTimes(
        scenario === 'revoked' ? 2 : 3,
      );
      expect(controller.getSnapshot().events).toEqual(
        scenario === 'changed' ? [replacement] : [],
      );
      if (scenario === 'revoked')
        expect(controller.getSnapshot().access).toBe('denied');
      if (scenario === 'unstable')
        expect(controller.getSnapshot().error).toBe(true);
    } finally {
      controller.stop();
    }
  },
);
