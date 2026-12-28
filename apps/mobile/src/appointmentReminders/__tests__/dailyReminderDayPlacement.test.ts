import * as civilTime from '../../i18n/civilTime';
import { createNavigationController } from '../../navigation/navigationController';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { replyFocus } from '../../replyNotifications/replyFocus';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { createDailyReminderConversation } from '../dailyReminderConversation';
import { parseDailyReminderEntry } from '../dailyReminderDelivery';

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  const target = replyFocus.get();
  if (target) replyFocus.clear(target);
});

/** Local midnight between 9 and 10 November 2026. In one zone the UTC day is
 * still the old one, and in the other it changed hours before. */
const zones = [
  { zone: 'Asia/Seoul', midnight: '2026-11-09T15:00:00Z' },
  { zone: 'America/Los_Angeles', midnight: '2026-11-10T08:00:00Z' },
];
const presses = [
  { name: 'shortly before midnight', delivered: -120, pressed: -30 },
  { name: 'shortly after midnight', delivered: -120, pressed: 30, past: true },
  {
    name: 'on the next morning',
    delivered: -7200,
    pressed: 32_400,
    past: true,
  },
  { name: 'after a delivery past midnight', delivered: 10, pressed: 30 },
];

test.each(zones.flatMap(zone => presses.map(press => ({ ...zone, ...press }))))(
  'a reminder pressed $name in $zone is placed by its own day',
  async ({ zone, midnight, delivered, pressed, past = false }) => {
    const at = (seconds: number) => Date.parse(midnight) + seconds * 1000;
    jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue(zone);
    jest.useFakeTimers({
      now: at(pressed),
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout'],
    });
    const entry = parseDailyReminderEntry({
      kind: 'daily_report',
      deliveryTimestamp: String(at(delivered) / 1000),
    })!;
    expect(entry.dateInObservedTimeZone).toBe(
      delivered < 0 ? '2026-11-09' : '2026-11-10',
    );
    const controller = createNavigationController<AppNavigationRoute>('root');
    const sessions = createConversationSessions();
    const active = sessions.getSnapshot().activeId;
    const openRoot = jest.fn(() => true);
    const open = createDailyReminderConversation({
      controller,
      sessions,
      confirm: async () => 'approved',
      openRoot,
    });
    // The second press finds the card of the first one.
    expect(await open(entry)).toBe('opened');
    expect(await open(entry)).toBe('opened');
    expect(openRoot).toHaveBeenCalledTimes(past ? 0 : 2);
    expect(controller.getSnapshot().routes.map(route => route.name)).toEqual(
      past ? ['root', 'conversation-follow-up'] : ['root'],
    );
    expect(replyFocus.get()?.messageId).toBe(past ? entry.entryKey : undefined);
    const { activeId, sessions: rows } = sessions.getSnapshot();
    expect(activeId).toBe(active);
    expect(rows.flatMap(row => row.taskCards ?? [])).toMatchObject([
      {
        id: entry.entryKey,
        task: { identity: { localDate: entry.dateInObservedTimeZone } },
      },
    ]);
    sessions.dispose();
  },
);
