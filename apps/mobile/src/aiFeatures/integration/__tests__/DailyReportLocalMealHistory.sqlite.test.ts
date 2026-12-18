import { mealNutritionTotals } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { food } from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { AiFeatureLocalData } from '../localData';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { generateDailyReportWithCalendar } from '../dailyReportGenerationRun';
import { dailyReportSupplement } from '../dailyReportSupplement';
import { dailyReportSectionDisplay } from '../../../ragConversation/dailyReportSectionDisplay';
import { withDailyReportSectionDisplay } from '../../../ragConversation/dailyReportSectionLayout';
import { parseConversationReport } from '../../../ragConversation/conversationReportTemplate';
import { readEligiblePromptTurns } from '../../../storage/conversationPromptTurns';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationDailyReport } from '../conversationDailyReport';
import {
  conversationDailyReportText,
  dailyReportPresentation,
} from '../conversationDailyReportText';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadFreshConversationDialogue } from '../freshConversationDialogue';
import {
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import {
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

function visibleReport(
  report: NonNullable<ReturnType<typeof parseConversationReport>>,
) {
  return {
    ...report,
    sections: report.sections.map(section => ({
      ...section,
      content: section.content.trim(),
    })),
  };
}
import { expectDailyReportPrivateModelReaders } from '../testSupport/expectDailyReportPrivateModelReaders';

test('a real saved Daily local-nutrition line must not enter the next prompt', async () => {
  const now = () => '2035-01-01T12:00:00.000Z';
  const day = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: now(),
  });
  if (day.status !== 'ready') throw Error('Expected day');
  await withMigratedDatabase(async ({ database }) => {
    await createRecordRepository(database).put(
      'health_observation',
      calendarTestObservation,
    );
    const reports = createDailyReportStorage(database);
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate');
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      loadMemoryRecords: async () => [],
      memoryStorage: { listRecords: async () => [] },
      rag: {
        index: async () => {
          throw new Error('Daily reader must not index.');
        },
        search: async () => {
          throw new Error('Daily reader must not search the embedding cache.');
        },
      },
    };
    const result = await generateDailyReportWithCalendar(
      {
        data,
        storage: reports,
        consent: { authorize: async () => 'authorized' },
        now,
        createRunId: () => 'independent-nutrition',
        resolveSelected: async () => selectedReportProvider(provider, true),
        deadlineContext: createDailyReportDeadlineContext(),
        conversationSupplement: dailyReportSupplement({
          day: day.context,
          observations: [],
          presentation: { sources: [] },
          meals: {
            modelFacts: [
              { time: '1월 1일 08:00', slot: '아침', menuNames: ['합성 메뉴'] },
            ],
            sources: [
              {
                id: 'synthetic-meal-only',
                label: '식단 기록',
                occurredAt: '2035-01-01T08:00:00.000Z',
                localDates: {
                  ingestedAt: '2035-01-01T08:05:00.000Z',
                  updatedAt: '2035-01-01T08:05:00.000Z',
                },
                slot: '아침',
                localNutrition: mealNutritionTotals([food()])!,
              },
            ],
            omittedCount: 0,
          },
          current: () => true,
          reprove: async () => true,
        }),
      },
      calendarTestRequest(),
      day,
    );
    expect(result.status).toBe('completed');
    expect(JSON.stringify(generate.mock.calls[0]?.[0])).not.toContain(
      '300 kcal',
    );
    const saved = await reports.lookup(day.context.identity);
    if (saved.status !== 'saved') throw Error(saved.status);
    const full = dailyReportPresentation(saved);
    expect(JSON.stringify(full.sections)).toContain('열량 300 kcal');
    const answer = conversationDailyReportText(saved);
    const display = dailyReportSectionDisplay(saved);
    const parsed = parseConversationReport(answer)!;
    expect(
      visibleReport(withDailyReportSectionDisplay(parsed, display, () => true)),
    ).toEqual(full);

    const storage = createConversationArtifactStorage(database);
    const session = { id: 'independent-daily-session', version: 0 };
    await storage.createSession(session.id, await storage.currentGeneration());
    const request = {
      id: 'independent-daily-answer',
      sessionId: session.id,
      question: 'Synthetic Daily',
      createdAt: now(),
    };
    await storage.startRequest({ ...request, sessionVersion: session.version });
    const feature = {
      retain: () => () => {},
      lookup: reports.lookup,
      start: () => ({
        status: 'started',
        cancel() {},
        result: Promise.resolve({ status: 'reused', runId: saved.runId }),
      }),
    } as unknown as Parameters<
      typeof createConversationDailyReport
    >[0]['feature'];
    const live = createConversationDailyReport({
      feature,
      sources: async () => ({ status: 'current', sources: [] }),
      registry: new LocalEvidenceReferenceRegistry(),
    });
    const output = await live(
      request.question,
      saved.context.identity,
      new AbortController().signal,
      {
        onRetentionCandidate: async candidate => {
          await storage.append({
            ...request,
            ...candidate,
            status: 'complete',
          });
        },
      },
    );
    if (output.status !== 'answer') throw new Error(output.status);
    expect(output.answer).toBe(answer);
    expect(output.answer).not.toContain('열량 300 kcal');
    expect(output.dailyReportSections).toEqual(display);

    const active = await database.execute(
      'SELECT status,input_json FROM conversation_requests WHERE id=?',
      [request.id],
    );
    expect(active.rows).toEqual([{ status: 'completed', input_json: null }]);
    const prep = (explicit: boolean) =>
      loadFreshConversationDialogue(
        {
          session,
          retainedHistory: explicit
            ? [{ id: request.id, question: request.question }]
            : [],
          messages: [],
          data: {
            ...data,
            openConversationArtifactStorage: async () => storage,
          },
          registry: new LocalEvidenceReferenceRegistry(),
          signal: new AbortController().signal,
        },
        !explicit,
      );
    const [implicit, explicit] = await Promise.all([prep(false), prep(true)]);
    const registry = new LocalEvidenceReferenceRegistry();
    const discovery = createConversationArtifactDiscovery({
      database,
      storage,
      data,
      registry,
    });
    const artifact = await discovery.read(request.id);
    const checkpoint = await readEligiblePromptTurns(
      database,
      session.id,
      session.version,
    );
    expect(implicit?.priorTurns[0]?.answer).toBe(answer);
    expect(explicit?.priorTurns[0]?.answer).toBe(answer);
    expect(checkpoint?.[0]?.answer).toBe(answer);
    expect(artifact?.content.answer).toBe(answer);
    for (const modelText of [
      implicit?.priorTurns,
      explicit?.priorTurns,
      checkpoint,
      artifact?.content,
    ])
      expect(JSON.stringify(modelText)).not.toContain('300 kcal');

    const stored = await storage.read(request.id);
    expect(stored?.answer).toBe(answer);
    expect(stored?.dailyReportSections).toEqual(display);
    expect(
      visibleReport(
        withDailyReportSectionDisplay(
          parseConversationReport(stored!.answer)!,
          stored?.dailyReportSections,
          () => true,
        ),
      ),
    ).toEqual(full);
    await expectDailyReportPrivateModelReaders(
      database,
      saved,
      request.id,
      session,
    );
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
