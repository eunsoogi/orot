import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { storeCalendarAccess } from '../calendarAccessRecord';
import { subscribeLocalSourceDeletion } from '../localDataClearEvents';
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

/** Calendar access governs only reading the Calendar again. A daily report
 * built from the Calendar while access was granted, its bookmark and the
 * saved visit questions that cite it stay shown as saved before this launch
 * observes access and after access is withdrawn. Display never reads the
 * Calendar or announces a change. */
test('a calendar-built daily report and what cites it stay shown after access is withdrawn', async () => {
  mockCalendar = calendarFixture();
  const calendarReads = jest.spyOn(mockCalendar.bridge, 'listEventsInRange');
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const database = connection.database;
    await runMigrations(database);
    const { repository, saved, open, writes } =
      await seedCalendarDailyReport(database);
    // With access, opening what it cites and its own sources re-reads the
    // Calendar range, which is unchanged.
    const opened = ['available', 'current'];
    expect(await openSavedCalendarSources(database, repository, saved)).toEqual(
      opened,
    );
    calendarReads.mockClear();
    const notices = jest.fn();
    const stop = subscribeLocalSourceDeletion(notices);
    // Before this launch observes access, and whatever an earlier launch
    // stored, the saved report is shown.
    expect(await open()).toEqual(shown);
    await storeCalendarAccess(database, 'fullAccess');
    expect(await open()).toEqual(shown);
    // Withdrawn access stops Calendar reads only; what was saved stays.
    await storeCalendarAccess(database, 'denied');
    expect(await open()).toEqual(shown);
    // Opening its citation and sources after withdrawal reads no Calendar
    // and writes nothing: the report stays as saved, not invalidated.
    const before = await writes();
    expect(await openSavedCalendarSources(database, repository, saved)).toEqual(
      opened,
    );
    expect(await writes()).toBe(before);
    await storeCalendarAccess(database, 'fullAccess');
    expect(await open()).toEqual(shown);
    stop();
    // No display read touched the calendar, and no change was announced.
    expect(notices).not.toHaveBeenCalled();
    expect(calendarReads).not.toHaveBeenCalled();
  } finally {
    calendarReads.mockRestore();
    connection.close();
    mockCalendar = undefined;
  }
});
