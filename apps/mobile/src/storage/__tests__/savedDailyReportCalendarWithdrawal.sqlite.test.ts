import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareReportCalendar } from '../../aiFeatures/integration/dailyReportSystemCalendar';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { CalendarRangeAccessLost } from '../../calendar/calendarRangeSnapshot';
import { storeCalendarAccess } from '../calendarAccessRecord';
import {
  seedCalendarDailyReport,
  shownSavedCalendarReport as shown,
} from '../testSupport/calendarDailyReportSeed';
import { openSavedCalendarSources } from '../testSupport/savedCalendarCitations';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
let mockCalendar: ReturnType<typeof calendarFixture> | undefined;
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar!.bridge,
}));

/** How Calendar access ended, or how the Calendar range itself changed,
 * after the report was saved with access. */
const withdrawn = [
  // The range read of this open is the first to answer that access is gone.
  'first read denied',
  // An earlier launch stored the withdrawal: no range read at all.
  'stored as withdrawn',
  // The first read of this open still had access; its proof read did not.
  'lost during proof',
] as const;
const changed = ['event deleted', 'event edited'] as const;
type Case = (typeof withdrawn)[number] | (typeof changed)[number];

async function openAfter(how: Case, lookup = true) {
  mockCalendar = calendarFixture();
  const list = mockCalendar.bridge.listEventsInRange;
  let reads = 0;
  // In `lost during proof`, only the next read after arming has access;
  // disarmed, every read is denied.
  let first = 0;
  const arm = (on = true) => {
    first = on ? reads + 1 : 0;
  };
  const calendarReads = jest
    .spyOn(mockCalendar.bridge, 'listEventsInRange')
    .mockImplementation(async (...range) => {
      reads++;
      return list(...range);
    });
  const connection = openSqliteTestDatabase(':memory:');
  const database = connection.database;
  await runMigrations(database);
  const seeded = await seedCalendarDailyReport(database);
  await storeCalendarAccess(database, 'fullAccess');
  if (how === 'first read denied') mockCalendar.revoke();
  if (how === 'stored as withdrawn') {
    await storeCalendarAccess(database, 'denied');
    mockCalendar.revoke();
  }
  if (how === 'event deleted') mockCalendar.change();
  if (how === 'lost during proof' || how === 'event edited') {
    // Neither delivers a store notification before the read answers.
    arm();
    calendarReads.mockImplementation(async (...range) => {
      const result = await list(...range);
      reads++;
      if (how === 'event edited')
        return {
          ...result,
          events: result.events.map(item => ({
            ...item,
            calendarStatus: 'confirmed' as const,
          })),
        };
      return reads === first ? result : { ...result, access: 'denied' };
    });
  }
  const invalidated = async () =>
    (
      await database.execute(
        'SELECT COUNT(*) AS n FROM conversation_invalid_summaries',
      )
    ).rows[0]?.n;
  const before = await seeded.writes();
  const readsBefore = reads;
  const looked = lookup
    ? await seeded.reports.lookup(seeded.identity)
    : undefined;
  const lookupReads = reads - readsBefore;
  const lookupWrites = (await seeded.writes()) - before;
  return {
    ...seeded,
    database,
    looked,
    lookupReads,
    lookupWrites,
    invalidated,
    before,
    arm: how === 'lost during proof' ? arm : (_on?: boolean) => {},
    readsSince: () => reads,
    finish() {
      calendarReads.mockRestore();
      connection.close();
      mockCalendar = undefined;
    },
  };
}

test.each(withdrawn)(
  'access withdrawn (%s) is no change: the saved report, its citation and sources open, nothing is written and no new Calendar sync starts',
  async how => {
    const opened = await openAfter(how);
    try {
      expect(opened.looked).toMatchObject({
        status: 'saved',
        runId: opened.saved.runId,
      });
      expect(opened.lookupReads).toBe(
        {
          'first read denied': 1,
          'stored as withdrawn': 0,
          'lost during proof': 2,
        }[how],
      );
      expect(opened.lookupWrites).toBe(0);
      expect(await opened.open()).toEqual(shown);
      // The visit question's Daily citation and the Daily's own sources each
      // start their own opening; in `lost during proof` each one's first
      // range read has access and its proof read is denied.
      const readsBefore = opened.readsSince();
      expect(
        await openSavedCalendarSources(
          opened.database,
          opened.repository,
          opened.saved,
          opened.arm,
        ),
      ).toEqual(['available', 'current']);
      if (how === 'lost during proof')
        expect(opened.readsSince() - readsBefore).toBeGreaterThanOrEqual(4);
      // No invalid marker, no cascade: the visit question is still saved.
      expect(await opened.writes()).toBe(opened.before);
      expect(await opened.invalidated()).toBe(0);
      expect(await opened.open()).toEqual(shown);
      // Withdrawn access still blocks reading the Calendar for a new report.
      await expect(
        prepareReportCalendar(opened.window.context),
      ).rejects.toBeInstanceOf(CalendarRangeAccessLost);
    } finally {
      opened.finish();
    }
  },
);

test.each(changed)(
  'a real Calendar change (%s) is the only case that invalidates the saved report',
  async how => {
    const opened = await openAfter(how);
    try {
      expect(opened.looked).toMatchObject({ status: 'stale' });
      expect(await opened.invalidated()).toBe(1);
    } finally {
      opened.finish();
    }
  },
);

test.each(['visit question citation', 'Daily original source'] as const)(
  'access lost during the proof of the %s opening alone writes nothing and keeps it openable',
  async path => {
    const opened = await openAfter('lost during proof', false);
    try {
      // Only this path's first read has access; the other one is denied.
      let index = 0;
      const target = path === 'visit question citation' ? 0 : 1;
      const statuses = await openSavedCalendarSources(
        opened.database,
        opened.repository,
        opened.saved,
        () => {
          opened.arm(index++ === target);
        },
      );
      expect(statuses[target]).toBe(target === 0 ? 'available' : 'current');
      expect(statuses).toEqual(['available', 'current']);
      expect(await opened.writes()).toBe(opened.before);
      expect(await opened.invalidated()).toBe(0);
      expect(await opened.open()).toEqual(shown);
    } finally {
      opened.finish();
    }
  },
);
