import '../../../../test-support/mocks/deviceKeychain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  EvidenceSpanSchema,
  SourceRecordSchema,
  VisitQuestionCreateSchema,
} from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../../aiFeatures/integration/evidenceUtils';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarFixture } from '../../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { storeCalendarAccess } from '../../../storage/calendarAccessRecord';
import { markCurrentVisitPeriod } from '../../../storage/legacyVisitPeriodQuarantine';
import { appendVisitQuestionPeriod } from '../../../storage/visitQuestionPeriods';
import { seedCalendarDailyReport } from '../../../storage/testSupport/calendarDailyReportSeed';
import {
  calendarCitationData,
  visitQuestionCiting,
} from '../../../storage/testSupport/savedCalendarCitations';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../../healthEvidence/healthContext/scope';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import { ConversationToolEvents } from '../../../ragConversation/ConversationToolEvents';
import { conversationToolLabel } from '../../../ragConversation/conversationToolLabels';
import { t } from '../../../i18n';
import { evidenceSpan, sourceRecord } from '../testSupport/persistenceFixtures';

let mockCalendar: ReturnType<typeof calendarFixture> | undefined;
jest.mock('../../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar!.bridge,
}));
jest.mock('../../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));

afterEach(() => {
  mockCalendar = undefined;
});

test('AC6: stored visit questions and Calendar citations stay readable and openable after Calendar revocation', async () => {
  mockCalendar = calendarFixture();
  const listEvents = jest.spyOn(mockCalendar.bridge, 'listEventsInRange');
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const db = connection.database;
    await prepareBorrowedDatabase(db);
    const records = createRecordRepository(db);
    const seeded = await seedCalendarDailyReport(db, {
      bookmarked: false,
      citeCalendar: true,
    });
    const parsedSource = SourceRecordSchema.parse(sourceRecord);
    const parsedSpan = EvidenceSpanSchema.parse(evidenceSpan);
    await records.put('source_record', parsedSource);
    await records.put('evidence_span', parsedSpan);
    const doc = syntheticCheckupDocument();
    await saveSyntheticDocument(db, doc, '2035-01-01T00:00:00+09:00');
    const docSpan = makeMedicalDocumentEvidenceSpans(
      doc,
      '2035-03-10T09:00:00.000Z',
    )[0]!;
    const readHealth = createHealthContextReader(db);
    const scope = {
      kind: 'health_context_period' as const,
      version: 1 as const,
      topic: 'measurements' as const,
      window: {
        fromInclusive: '2035-01-01T00:00:00Z',
        toExclusive: '2035-01-02T00:00:00Z',
        timeZone: 'UTC',
      },
    };
    const report = await readHealth(scope.window, [scope.topic]);
    const healthSource = {
      scope,
      revision: healthContextRevision(scope, report),
      deletionGeneration: report.deletionGeneration,
    };
    const base = visitQuestionCiting(seeded.saved);
    const question = VisitQuestionCreateSchema.parse({
      ...base,
      evidenceSpanIds: [evidenceSpan.id, docSpan.id],
      healthContextSources: [healthSource],
    });
    await records.transaction(async (writer, sql) => {
      await writer.put('visit_question', question);
      if (sql) {
        await markCurrentVisitPeriod(sql, question);
        await appendVisitQuestionPeriod(sql, question.id, healthSource);
      }
    });

    await storeCalendarAccess(db, 'denied');
    listEvents.mockClear();

    const registry = new LocalEvidenceReferenceRegistry();
    const loaded = await loadSavedVisitQuestionState({
      appointmentId: 'synthetic-appointment',
      records,
      sourceReader: createLocalHealthEvidenceRepository(db),
      registry,
      readHealthContext: readHealth,
      data: calendarCitationData(db),
    });
    if (loaded.status !== 'ready') throw new Error(JSON.stringify(loaded));
    expect(loaded.questions).toHaveLength(1);
    const [restored] = loaded.questions;
    expect(restored!.citations).toHaveLength(3);
    expect(restored!.generatedArtifactContext).toHaveLength(1);
    const signal = new AbortController().signal;
    for (const c of [
      ...restored!.citations,
      ...(restored!.generatedArtifactContext ?? []),
    ])
      expect(
        (await registry.readSource(c, signal, 'saved-source')).status,
      ).toBe('available');
    expect(listEvents).not.toHaveBeenCalled();
  } finally {
    listEvents.mockRestore();
    connection.close();
  }
});

test('AC6: historical tool events naming legacy visit-question IDs render preserved labels and open sources', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const db = connection.database;
    await prepareBorrowedDatabase(db);
    const storage = createConversationArtifactStorage(db);
    await storage.createSession(
      'visit-session',
      await storage.currentGeneration(),
    );
    const baseInput = {
      sessionId: 'visit-session',
      messageId: 'msg-1',
      createdAt: '2026-10-01T00:00:00.000Z',
      sessionVersion: 0,
    };
    const obs = healthObservation(
      'legacy-obs',
      'heart_rate',
      '2026-10-01T00:00:00Z',
    );
    const rev = fingerprint(obs);
    await createRecordRepository(db).put('health_observation', obs);
    const recordRef = {
      sourceKind: 'personal_record' as const,
      sourceId: obs.id,
      sourceRevision: rev,
      evidenceId: obs.id,
      evidenceRevision: rev,
      effectiveTime: obs.effectiveAt ?? null,
      reviewState: 'unknown' as const,
      locator: null,
    };
    const baseEvent = {
      version: 1 as const,
      operationRunId: 'run-legacy',
      status: 'completed' as const,
    };
    await storage.appendToolEvent({
      ...baseInput,
      event: {
        ...baseEvent,
        callId: 'call-record',
        toolName: 'visit-question-personal-record-search',
        order: 1,
        inputSummary: { sourceKind: 'personal_record' },
        resultSummary: { referenceCount: 1 },
        sources: [recordRef],
      },
      dependencies: [
        {
          reference: recordRef,
          records: [{ kind: 'health_observation', id: obs.id, revision: rev }],
        },
      ],
    });
    await storage.appendToolEvent({
      ...baseInput,
      event: {
        ...baseEvent,
        callId: 'call-memory',
        toolName: 'visit-question-reviewed-memory-search',
        order: 2,
        inputSummary: { sourceKind: 'reviewed_memory' },
        resultSummary: { referenceCount: 0 },
        sources: [],
      },
    });
    const stored = (await storage.readToolTurns('visit-session'))[0]!
      .toolEvents;
    expect(stored.map(e => e.toolName)).toEqual([
      'visit-question-personal-record-search',
      'visit-question-reviewed-memory-search',
    ]);
    const onOpenSource = jest.fn();
    await render(
      <ConversationToolEvents
        events={stored}
        messageId="msg-1"
        durableMessageId="msg-1"
        sessionId="visit-session"
        allowSourceActions
        resolveToolSource={() => stored[0]!.sources[0] as never}
        onOpenSource={onOpenSource}
        onLinkError={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByTestId('rag-tool-group-toggle'));
    expect(
      screen.getByText(conversationToolLabel('local-personal-records')),
    ).toBeTruthy();
    expect(
      screen.getByText(conversationToolLabel('local-reviewed-memory')),
    ).toBeTruthy();
    expect(
      screen.queryByText(t('ragConversation.tool.name.unknown')),
    ).toBeNull();
    await fireEvent.press(
      screen.getByTestId('rag-tool-event-run-legacy-call-record-toggle'),
    );
    await fireEvent.press(
      screen.getByTestId('rag-tool-event-run-legacy-call-memory-toggle'),
    );
    await fireEvent.press(
      screen.getByRole('button', {
        name: `${t('ragConversation.tool.openSource')} ${t('ragConversation.tool.sourceKind.personalRecord')}`,
      }),
    );
    expect(onOpenSource).toHaveBeenCalledTimes(1);
    expect(onOpenSource).toHaveBeenCalledWith(stored[0]!.sources[0]);
  } finally {
    connection.close();
  }
});
