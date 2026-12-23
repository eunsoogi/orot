import {
  acquireSharedCalendarAutoSync,
  getSharedCalendarAutoSyncController,
  requestSharedCalendarAccessAndSync,
  syncSharedCalendarOnly,
} from '../sharedCalendarAutoSync';
import {
  bridge as createBridgeFixture,
  deferred,
  event,
  fullAccess,
} from '../testSupport/calendarAutoSyncFixtures';
import type { UpcomingCalendarEvents } from '../types';

test('shares one controller and EventKit subscription per bridge with reference-counted lifecycle', () => {
  const remove = jest.fn();
  const calendar = createBridgeFixture({
    addEventStoreListener: jest.fn(() => ({ remove })),
  });
  const a = getSharedCalendarAutoSyncController(calendar.value);
  const b = getSharedCalendarAutoSyncController(calendar.value);
  expect(a).toBe(b);

  const release1 = acquireSharedCalendarAutoSync(calendar.value);
  const release2 = acquireSharedCalendarAutoSync(calendar.value);
  expect(calendar.value.addEventStoreListener).toHaveBeenCalledTimes(1);

  release1();
  release1(); // Idempotent.
  expect(remove).not.toHaveBeenCalled();

  release2();
  expect(remove).toHaveBeenCalledTimes(1);
});

test('requestSharedCalendarAccessAndSync notifies onAccessResolved before the upcoming read finishes and keeps events on the shared controller', async () => {
  const pendingEvents = deferred<UpcomingCalendarEvents>();
  const calendar = createBridgeFixture({
    requestEventAccess: jest.fn(async () => 'fullAccess' as const),
    listUpcomingEvents: jest.fn(() => pendingEvents.promise),
  });

  const notifications: string[] = [];
  const run = requestSharedCalendarAccessAndSync(calendar.value, access => {
    notifications.push(`access:${access}`);
  });

  await Promise.resolve();
  await Promise.resolve();
  expect(calendar.value.requestEventAccess).toHaveBeenCalledTimes(1);

  pendingEvents.resolve(fullAccess(event('clinic-visit')));
  const outcome = await run;
  expect(outcome).toEqual({ status: 'synced', access: 'fullAccess' });
  expect(notifications).toEqual(['access:fullAccess']);
  expect(
    getSharedCalendarAutoSyncController(calendar.value).getSnapshot().events,
  ).toEqual([event('clinic-visit')]);
});

test('syncSharedCalendarOnly refreshes without prompting iOS again', async () => {
  const calendar = createBridgeFixture({
    listUpcomingEvents: jest.fn(async () => fullAccess(event('checkup'))),
  });
  const outcome = await syncSharedCalendarOnly(calendar.value);
  expect(outcome).toEqual({ status: 'synced', access: 'fullAccess' });
  expect(calendar.value.requestEventAccess).not.toHaveBeenCalled();
});
