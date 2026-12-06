import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { prepareReportCalendar } from '../../aiFeatures/integration/dailyReportSystemCalendar';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { storeCalendarAccess } from '../calendarAccessRecord';
import { readDailyReportPresentation } from '../dailyReportPresentation';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { subscribeLocalSourceDeletion } from '../localDataClearEvents';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createDailyReportStorage } from '../dailyReportStorage';
import { prepareOwnedDailyBookmarkFixtureSession } from '../testSupport/dailyBookmarkDeviceSelectionFixture';
import { withoutSavedReportChecks } from '../testSupport/withoutSavedReportChecks';
import {
  openSavedCalendarSources,
  visitQuestionCiting,
} from '../testSupport/savedCalendarCitations';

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

    const saved = await readDailyReportPresentation(database, identity.key);
    if (saved?.status !== 'saved') throw new Error('Expected saved report');
    await repository.put('visit_question', visitQuestionCiting(saved));
    const open = async () => {
      const [first, second] = await withoutSavedReportChecks(async () => [
        await conversations.readSavedGeneratedReportReference(
          turn.id,
          () => true,
        ),
        await conversations.readSavedGeneratedReportReference(
          turn.id,
          () => true,
        ),
      ]);
      const daily = await readDailyReportPresentation(database, identity.key);
      const visit = await loadSavedVisitQuestionState({
        appointmentId: 'synthetic-appointment',
        records: repository,
        sourceReader: createLocalHealthEvidenceRepository(database),
        registry: new LocalEvidenceReferenceRegistry(),
      });
      return [
        first?.report.observations[0]?.text,
        second?.report.observations[0]?.text,
        daily?.status === 'saved' ? daily.report.observations[0]?.text : null,
        visit.status === 'ready'
          ? visit.questions.map(q => q.questionText)
          : visit.status,
      ];
    };
    const shown = [
      'Original report',
      'Original report',
      'Original report',
      ['Synthetic Calendar-derived question'],
    ];
    const writes = async () =>
      (await database.execute('SELECT total_changes() AS n')).rows[0]?.n;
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
    // Access lost before the record stored it: the range read only answers
    // that access is gone, and the saved report is still kept as saved.
    mockCalendar!.revoke();
    const lost = await writes();
    expect(await openSavedCalendarSources(database, repository, saved)).toEqual(
      opened,
    );
    expect(await writes()).toBe(lost);
    expect(await open()).toEqual(shown);
  } finally {
    calendarReads.mockRestore();
    connection.close();
    mockCalendar = undefined;
  }
});
