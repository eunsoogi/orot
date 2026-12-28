import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/unlockedDevice';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import * as access from '../calendarAccessRecord';
import { subscribeLocalSourceDeletion } from '../localDataClearEvents';
import {
  seedCalendarDailyReport,
  shownSavedCalendarReport as shown,
} from '../testSupport/calendarDailyReportSeed';
import {
  calendarCitationData,
  openSavedCalendarSources,
} from '../testSupport/savedCalendarCitations';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import * as dailyDatabase from '../../aiFeatures/integration/openDailyReportDatabase';

jest.mock('../../aiFeatures/integration/openDailyReportDatabase', () => ({
  openDailyReportDatabase: jest.fn(),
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
  const stored = jest.spyOn(access, 'storedCalendarAccessWithdrawn');
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const database = connection.database;
    await prepareBorrowedDatabase(database);
    const { repository, saved, open, writes } = await seedCalendarDailyReport(
      database,
      { citeCalendar: true },
    );
    jest
      .mocked(dailyDatabase.openDailyReportDatabase)
      .mockResolvedValue(database);
    // Even before the first permission observation, opening a stored link
    // cannot start a sync or wait for a permission answer.
    const pending = () => new Promise<never>(() => {});
    stored.mockClear().mockImplementation(pending);
    calendarReads.mockClear().mockImplementation(pending);
    const opened = ['available', 'current'];
    expect(await openSavedCalendarSources(database, repository, saved)).toEqual(
      opened,
    );
    expect([stored.mock.calls.length, calendarReads.mock.calls.length]).toEqual(
      [0, 0],
    );
    const data = calendarCitationData(database);
    const conversation = createConversationArtifactStorage(database);
    const selected = jest.spyOn(conversation, 'readSelectedArchivedCitation');
    const authorize = jest.fn();
    const services = createAiFeatureServices(
      { authorize },
      {
        loadLocalData: async () => ({
          ...data,
          openConversationArtifactStorage: async () => conversation,
        }),
      },
    );
    const signal = new AbortController().signal;
    const links = await services.dailyReportSources!(
      saved.context.identity,
      saved.runId,
      saved.revision,
      signal,
      'saved-source',
    );
    if (links.status !== 'current') throw new Error('Missing saved links.');
    const calendar = links.sources.find(
      link => link.sourceKind === 'generated_artifact',
    );
    if (!calendar) throw new Error('Missing saved Calendar citation.');
    expect(await services.readSource(calendar, signal)).toMatchObject({
      status: 'available',
      document: { analysis: { hypotheses: [{ summary: 'Original report' }] } },
    });
    const reference = services.resolveSource(calendar)!;
    selected.mockResolvedValue({
      kind: 'generated_summary',
      id: saved.runId,
      revision: reference.sourceRevision,
      reference,
    });
    const archived = await services.resolveArchivedCitation!(
      {
        sessionId: 'synthetic',
        sessionVersion: 0,
        turnId: 'turn',
        createdAt: '2035-01-01T12:02:00Z',
      },
      0,
      signal,
    );
    if (archived?.kind !== 'detail') throw new Error('Missing archived link.');
    const readArchived = () =>
      services.readColdConversationSource!(
        archived.owner,
        archived.reference,
        signal,
      );
    expect(await readArchived()).toMatchObject({ status: 'available' });
    expect(selected).toHaveBeenCalledTimes(3);
    expect(authorize).not.toHaveBeenCalled();
    const notices = jest.fn();
    const stop = subscribeLocalSourceDeletion(notices);
    // Before this launch observes access, and whatever an earlier launch
    // stored, the saved report is shown.
    expect(await open()).toEqual(shown);
    await access.storeCalendarAccess(database, 'fullAccess');
    expect(await open()).toEqual(shown);
    // Withdrawn access stops Calendar reads only; what was saved stays.
    await access.storeCalendarAccess(database, 'denied');
    expect(await open()).toEqual(shown);
    // Opening its citation and sources after withdrawal reads no Calendar
    // and writes nothing: the report stays as saved, not invalidated.
    const before = await writes();
    expect(await openSavedCalendarSources(database, repository, saved)).toEqual(
      opened,
    );
    expect(await readArchived()).toMatchObject({ status: 'available' });
    expect(await writes()).toBe(before);
    await access.storeCalendarAccess(database, 'fullAccess');
    expect(await open()).toEqual(shown);
    stop();
    // No display read touched the calendar, and no change was announced.
    expect(notices).not.toHaveBeenCalled();
    expect(calendarReads).not.toHaveBeenCalled();
    expect(stored).not.toHaveBeenCalled();
  } finally {
    stored.mockRestore();
    calendarReads.mockRestore();
    connection.close();
    mockCalendar = undefined;
  }
});
