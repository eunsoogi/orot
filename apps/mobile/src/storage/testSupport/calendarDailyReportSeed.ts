import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { prepareReportCalendar } from '../../aiFeatures/integration/dailyReportSystemCalendar';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createDailyReportStorage } from '../dailyReportStorage';
import { readDailyReportPresentation } from '../dailyReportPresentation';
import { prepareOwnedDailyBookmarkFixtureSession } from './dailyBookmarkDeviceSelectionFixture';
import { visitQuestionCiting } from './savedCalendarCitations';
import { withoutSavedReportChecks } from './withoutSavedReportChecks';

/** What a calendar-built saved Daily Report shows when opened from each
 * surface: its two bookmark reads, the Daily read and its visit question. */
export const shownSavedCalendarReport = [
  'Original report',
  'Original report',
  'Original report',
  ['Synthetic Calendar-derived question'],
];

/** Open the report from each surface; returns what each shows. */
export async function openSavedCalendarReport(
  database: SqlDatabase,
  identityKey: string,
) {
  const conversations = createConversationArtifactStorage(database);
  const [first, second] = await withoutSavedReportChecks(async () => [
    await conversations.readSavedGeneratedReportReference(
      'calendar-turn',
      () => true,
    ),
    await conversations.readSavedGeneratedReportReference(
      'calendar-turn',
      () => true,
    ),
  ]);
  const daily = await readDailyReportPresentation(database, identityKey);
  const visit = await loadSavedVisitQuestionState({
    appointmentId: 'synthetic-appointment',
    records: createRecordRepository(database),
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
}

/** Save a synthetic Daily Report built from the Calendar while access was
 * granted, with a bookmark and a reviewed visit question that cite it. The
 * Calendar bridge must already be mocked by the calling test. */
export async function seedCalendarDailyReport(
  database: SqlDatabase,
  { bookmarked = true, citeCalendar = false } = {},
) {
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
  const stored = await reports.save({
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
            sourceReferences: [
              { source: 'manual', recordId: cited.id },
              ...(citeCalendar
                ? [
                    {
                      source: 'system_calendar' as const,
                      recordId: prepared.binding.recordId,
                    },
                  ]
                : []),
            ],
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
  });
  if (stored.status !== 'saved') throw new Error('Unsaved calendar fixture');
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
  /** Save the Daily bookmark of the follow-up turn, as the app button does.
   * Saving it still runs the full check, calendar included. */
  const bookmark = () =>
    conversations.bookmarkDailyReport({
      artifactId: turn.id,
      lease: { id: turn.sessionId, version: 0 },
      current: () => true,
    });
  if (bookmarked && !(await bookmark()))
    throw new Error('Unsaved calendar bookmark');
  const saved = await readDailyReportPresentation(database, identity.key);
  if (saved?.status !== 'saved') throw new Error('Expected saved report');
  await repository.put('visit_question', visitQuestionCiting(saved));
  const open = () => openSavedCalendarReport(database, identity.key);
  /** Rows changed so far on this connection. */
  const writes = async () =>
    Number((await database.execute('SELECT total_changes() AS n')).rows[0]?.n);
  return {
    window,
    identity,
    reports,
    repository,
    saved,
    open,
    writes,
    bookmark,
  };
}
