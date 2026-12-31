import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { mealNutritionTotals } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { food } from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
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

import {
  dailyPrivateReaderData,
  expectDailyReportPrivateModelReaders,
} from '../testSupport/expectDailyReportPrivateModelReaders';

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
    await database.execute(
      "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES ('synthetic-meal-only', ?1, '2035-01-01', ?1, '{}')",
      ['2035-01-01T08:00:00.000Z'],
    );
    const reports = createDailyReportStorage(database);
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate');
    const data = dailyPrivateReaderData(database);
    const menu = food();
    const result = await generateDailyReportWithCalendar(
      {
        clearGeneration: null,
        data,
        storage: reports,
        consent: dailyTestConsent(),
        now,
        createRunId: () => 'independent-nutrition',
        resolveSelected: async () => selectedReportProvider(provider, true),
        deadlineContext: createDailyReportDeadlineContext(),
        conversationSupplement: dailyReportSupplement({
          maySend: () => true,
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
                localNutrition: mealNutritionTotals([
                  {
                    ...menu,
                    nutrientsPerServing: {
                      ...menu.nutrientsPerServing,
                      sodiumMg: 180,
                      proteinG: 18,
                    },
                  },
                ])!,
              },
            ],
            omittedCount: 0,
          },
        }),
      },
      calendarTestRequest(),
      day,
    );
    expect(result.status).toBe('completed');
    const firstPrompt = JSON.stringify(generate.mock.calls[0]?.[0]);
    expect(firstPrompt).not.toContain('300 kcal');
    expect(firstPrompt).not.toContain('180 mg');
    const saved = await reports.lookup(day.context.identity);
    if (saved.status !== 'saved') throw Error(saved.status);
    const full = dailyReportPresentation(saved);
    expect(JSON.stringify(full.sections)).toContain(
      '열량 300 kcal, 나트륨 180 mg',
    );
    expect(JSON.stringify(full.sections)).not.toContain('단백질 18 g');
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
      expect(JSON.stringify(modelText)).not.toMatch(/300 kcal|180 mg/u);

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
