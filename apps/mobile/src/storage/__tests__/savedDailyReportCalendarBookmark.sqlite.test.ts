import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import {
  seedCalendarDailyReport,
  shownSavedCalendarReport as shown,
} from '../testSupport/calendarDailyReportSeed';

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

/** Calendar access while a new Daily bookmark is saved. The bookmark check
 * reads the range, revalidates it on opening, and revalidates it again
 * after the retained records. Reads are counted from the bookmark. */
const cases = {
  'access kept': { allowed: Infinity, pinned: true, kept: true },
  'first read denied': { allowed: 0, pinned: false, kept: true },
  'access lost at the opening proof': { allowed: 1, pinned: false, kept: true },
  'access lost at the final proof': { allowed: 2, pinned: false, kept: true },
  'Calendar event edited': { allowed: Infinity, pinned: false, kept: false },
} as const;

test.each(Object.keys(cases) as (keyof typeof cases)[])(
  'saving a new Daily bookmark (%s) invalidates the saved report only for a real Calendar change',
  async how => {
    const { allowed, pinned, kept } = cases[how];
    mockCalendar = calendarFixture();
    const list = mockCalendar.bridge.listEventsInRange;
    let counting = false;
    let reads = 0;
    const calendarReads = jest
      .spyOn(mockCalendar.bridge, 'listEventsInRange')
      .mockImplementation(async (...range) => {
        const result = await list(...range);
        if (!counting) return result;
        // No store notification precedes either answer.
        if (how === 'Calendar event edited')
          return {
            ...result,
            events: result.events.map(item => ({
              ...item,
              calendarStatus: 'confirmed' as const,
            })),
          };
        return reads++ < allowed ? result : { ...result, access: 'denied' };
      });
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const database = connection.database;
      await runMigrations(database);
      const seeded = await seedCalendarDailyReport(database, {
        bookmarked: false,
      });
      const invalidated = async () =>
        Number(
          (
            await database.execute(
              'SELECT COUNT(*) AS n FROM conversation_invalid_summaries',
            )
          ).rows[0]?.n,
        );
      counting = true;
      const before = await seeded.writes();
      const withdrawn = jest.fn();
      expect(await seeded.bookmark(withdrawn)).toBe(pinned);
      // Only a refusal for withdrawn access says so, for its own notice.
      expect(withdrawn).toHaveBeenCalledTimes(kept && !pinned ? 1 : 0);
      counting = false;
      const [, , daily, questions] = await seeded.open();
      expect(daily).toBe(shown[2]);
      if (kept) {
        // Withdrawn access may refuse the new bookmark, but it is no change:
        // no invalid marker, and the saved visit question that cites the
        // report stays.
        expect(await invalidated()).toBe(0);
        expect(questions).toEqual(shown[3]);
        if (!pinned) expect(await seeded.writes()).toBe(before);
      } else {
        expect(await invalidated()).toBe(1);
        expect(questions).not.toEqual(shown[3]);
      }
      if (how !== 'access kept' && how !== 'Calendar event edited')
        expect(reads).toBe(allowed + 1);
    } finally {
      calendarReads.mockRestore();
      connection.close();
      mockCalendar = undefined;
    }
  },
);
