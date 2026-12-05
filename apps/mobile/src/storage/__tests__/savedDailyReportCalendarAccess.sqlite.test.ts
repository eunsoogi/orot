import { HealthObservationSchema } from '@orot/domain';
import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { prepareReportCalendar } from '../../aiFeatures/integration/dailyReportSystemCalendar';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { recordCalendarAccess } from '../calendarAccessRecord';
import { subscribeLocalSourceDeletion } from '../localDataClearEvents';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createDailyReportStorage } from '../dailyReportStorage';
import { prepareOwnedDailyBookmarkFixtureSession } from '../testSupport/dailyBookmarkDeviceSelectionFixture';
import { withoutSavedReportChecks } from '../testSupport/withoutSavedReportChecks';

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

// Full access as an earlier launch stored it; not trusted by this launch.
async function recordCalendarAccessFromEarlierLaunch(database: SqlDatabase) {
  await database.execute(
    'CREATE TABLE IF NOT EXISTS calendar_access_record (singleton INTEGER PRIMARY KEY, full_access INTEGER NOT NULL)',
  );
  await database.execute(
    'INSERT OR REPLACE INTO calendar_access_record VALUES (1, 1)',
  );
}

const tick = () => new Promise<void>(resolve => setImmediate(() => resolve()));

/** Withdrawing calendar access hides a saved daily report built from the
 * system calendar, and granting it again shows the report. Until this launch
 * observes access the report stays hidden; changes are announced. The detail reads
 * only the access the app last stored, never the calendar. */
test('a calendar-built daily report bookmark follows the stored calendar access', async () => {
  mockCalendar = calendarFixture();
  const calendarReads = jest.spyOn(mockCalendar.bridge, 'listEventsInRange');
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const database = connection.database;
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const reports = createDailyReportStorage(database);
    const window = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (window.status !== 'ready') throw new Error('Invalid calendar fixture');
    const identity = window.context.identity;
    await reports.lookup(identity);
    const cited = HealthObservationSchema.parse({
      id: 'synthetic-observation',
      effectiveAt: '2035-01-01T01:00:00Z',
      recordedAt: '2035-01-01T01:00:00Z',
      ingestedAt: '2035-01-01T01:00:00Z',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      observationKind: 'measurement',
      concept: 'heart_rate',
      value: { kind: 'quantity', amount: 72, unit: 'count/min' },
    });
    await repository.put('health_observation', cited);
    const revision = fingerprint(cited);
    const prepared = await prepareReportCalendar(window.context);
    prepared.snapshot.dispose();
    const base = createDailyReportContext(
      window.context,
      {
        revision: 'synthetic-snapshot',
        ...(await readHealthContextGeneration(database)),
        records: [
          {
            source: 'manual',
            recordId: cited.id,
            revision,
            occurrence: { startInclusive: cited.effectiveAt! },
            ingestedAt: cited.ingestedAt,
          },
        ],
        coverage: [],
      },
      { providerId: 'synthetic-local', modelId: 'synthetic-model' },
    );
    const context = {
      ...base,
      systemCalendar: prepared.binding,
      sourceSnapshot: {
        ...base.sourceSnapshot,
        records: [...base.sourceSnapshot.records, prepared.source],
      },
    };
    expect(
      await reports.save({
        runId: 'daily-report-calendar',
        context,
        result: {
          status: 'completed',
          report: {
            schemaVersion: 1,
            identity,
            generatedAt: '2035-01-01T12:01:00Z',
            observations: [
              {
                text: 'Original report',
                sourceReferences: [{ source: 'manual', recordId: cited.id }],
              },
            ],
            supportedContext: [],
            coverage: [],
            followUpQuestions: [],
          },
        },
        lineage: [
          {
            source: 'manual',
            recordId: cited.id,
            kind: 'health_observation',
            localId: cited.id,
            revision,
          },
        ],
        mode: { kind: 'initial' },
      }),
    ).toEqual({ status: 'saved' });
    const conversations = createConversationArtifactStorage(database);
    await prepareOwnedDailyBookmarkFixtureSession(conversations, false);
    const turn = {
      id: 'calendar-turn',
      sessionId: 'follow-up-session',
      createdAt: '2035-01-01T12:02:00.000Z',
      providerId: 'synthetic-local',
      modelId: 'synthetic-model',
      status: 'complete' as const,
      question: 'What does this report mean?',
      answer: 'Synthetic answer.',
      dailyReport: { identity, runId: 'daily-report-calendar', revision: 1 },
      sources: [],
      citations: [],
    };
    await conversations.startRequest({
      id: turn.id,
      question: turn.question,
      sessionId: turn.sessionId,
      sessionVersion: 0,
      createdAt: turn.createdAt,
    });
    await conversations.append(turn);
    // Saving the bookmark still runs the full check, calendar included.
    expect(
      await conversations.bookmarkDailyReport({
        artifactId: turn.id,
        lease: { id: turn.sessionId, version: 0 },
        current: () => true,
      }),
    ).toBe(true);

    const open = () =>
      withoutSavedReportChecks(async () => [
        await conversations.readSavedGeneratedReportReference(
          turn.id,
          () => true,
        ),
        await conversations.readSavedGeneratedReportReference(
          turn.id,
          () => true,
        ),
      ]);
    calendarReads.mockClear();
    const notices = jest.fn();
    const stop = subscribeLocalSourceDeletion(notices);
    // Startup race: before this launch observes access, the value stored by
    // an earlier launch is not trusted and the report stays hidden.
    await recordCalendarAccessFromEarlierLaunch(database);
    expect(await open()).toEqual([null, null]);
    // The first observation announces it, so the open display reads again.
    await recordCalendarAccess(database, 'fullAccess');
    expect(notices).toHaveBeenCalledTimes(1);
    const shown = await open();
    expect(shown.map(r => r?.report.observations[0]?.text)).toEqual([
      'Original report',
      'Original report',
    ]);
    // Unchanged access neither writes nor announces.
    await recordCalendarAccess(database, 'fullAccess');
    expect(notices).toHaveBeenCalledTimes(1);

    // Access withdrawn: the change is announced to open displays at once,
    // and their next read hides the report.
    await recordCalendarAccess(database, 'denied');
    expect(notices).toHaveBeenCalledTimes(2);
    expect(await open()).toEqual([null, null]);

    await recordCalendarAccess(database, 'fullAccess');
    expect(notices).toHaveBeenCalledTimes(3);
    expect(await open()).toEqual(shown);

    // Withdrawal hides at once, before its write lands, for an open display
    // (the notice) and a reopened one; a failed write still hides.
    let release!: () => void;
    const held = {
      execute: database.execute.bind(database),
      transaction: (work: Parameters<SqlDatabase['transaction']>[0]) =>
        new Promise<void>(resolve => (release = resolve)).then(() =>
          database.transaction(work),
        ),
    } as SqlDatabase;
    const writing = recordCalendarAccess(held, 'denied');
    expect(notices).toHaveBeenCalledTimes(4);
    expect(await open()).toEqual([null, null]);
    while (!release) await tick();
    release();
    await writing;
    await recordCalendarAccess(database, 'fullAccess');
    expect(await open()).toEqual(shown);
    const failing = {
      execute: database.execute.bind(database),
      transaction: async () => {
        throw new Error('Synthetic write failure');
      },
    } as unknown as SqlDatabase;
    await expect(recordCalendarAccess(failing, 'denied')).rejects.toThrow();
    expect(notices).toHaveBeenCalledTimes(6);
    expect(await open()).toEqual([null, null]);
    stop();
    // No display read touched the calendar.
    expect(calendarReads).not.toHaveBeenCalled();
  } finally {
    calendarReads.mockRestore();
    connection.close();
    mockCalendar = undefined;
  }
});
