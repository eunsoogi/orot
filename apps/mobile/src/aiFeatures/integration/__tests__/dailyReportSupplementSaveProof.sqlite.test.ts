import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { mealNutritionTotals } from '@orot/domain';
import { food } from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { dailyReportPresentation } from '../conversationDailyReportText';
import { dailyReportSupplementDisplayRows } from '../dailyReportSupplementDisplay';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';
import { calendarTestRequest } from '../testSupport/dailyReportCalendarTestFixture';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { generateDailyReportWithCalendar } from '../dailyReportGenerationRun';
import { dailyReportSupplement } from '../dailyReportSupplement';
import {
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

// Consent for a text request cannot outlive the evidence it contains.
test.each([
  ['unchanged', 'completed'],
  ['unchanged remote', 'completed'],
  ['removed during generation', 'failed'],
  ['removed during consent', 'failed'],
  ['revoked during consent', 'failed'],
] as const)(
  'daily text dispatch and save with supplemental evidence %s → %s',
  async (state, status) => {
    const now = () => '2035-01-01T12:00:00Z';
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: now(),
    });
    if (calendar.status !== 'ready') throw new Error('Expected calendar');
    await withMigratedDatabase(async ({ database }) => {
      await createRecordRepository(database).put(
        'health_observation',
        calendarTestObservation,
      );
      const storage = createDailyReportStorage(database);
      const provider = reportProvider();
      const generate = jest.spyOn(provider, 'generate');
      const duringConsent = state.endsWith('during consent');
      const remote = duringConsent || state === 'unchanged remote';
      let authorized = false;
      const reprove = jest.fn(async () =>
        state === 'removed during generation'
          ? generate.mock.calls.length === 0
          : !(authorized && state === 'removed during consent'),
      );
      const result = await generateDailyReportWithCalendar(
        {
          data: createLocalEvidenceData(database),
          storage,
          consent: dailyTestConsent(async () => {
            authorized = true;
            return 'authorized';
          }),
          now,
          createRunId: () => 'photo-proof-run',
          resolveSelected: async () => selectedReportProvider(provider, remote),
          deadlineContext: createDailyReportDeadlineContext(),
          conversationSupplement: dailyReportSupplement({
            day: calendar.context,
            observations: [
              { id: 'image-1', visualObservation: '손등의 붉은 반점' },
            ],
            presentation: {
              sources: [
                {
                  id: 'image-1',
                  replyId: 'photo-reply:' + '1'.repeat(32),
                  position: 1,
                  label: '대화 사진 · 첨부일 2035-01-01',
                  submittedAt: '2035-01-01T03:00:00.000Z',
                },
              ],
            },
            meals: {
              modelFacts: [
                {
                  time: '1월 1일 08:00',
                  slot: '아침',
                  menuNames: ['합성 메뉴'],
                },
              ],
              sources: [
                {
                  id: 'synthetic-nutrition-citation',
                  label: '식단 기록 · 1월 1일 08:00 아침',
                  occurredAt: '2035-01-01T08:00:00.000Z',
                  slot: '아침',
                  localNutrition: mealNutritionTotals([food()])!,
                },
              ],
              omittedCount: 0,
            },
            current: () => !(authorized && state === 'revoked during consent'),
            reprove,
          }),
        },
        calendarTestRequest(),
        calendar,
      );
      expect(authorized).toBe(remote);
      expect(generate).toHaveBeenCalledTimes(duringConsent ? 0 : 1);
      expect(result.status).toBe(status);
      if (state === 'removed during generation')
        expect(result).toEqual({
          status: 'failed',
          code: 'source_unconfirmed_after_dispatch',
        });
      if (state !== 'revoked during consent')
        expect(reprove).toHaveBeenCalled();
      const saved = await storage.lookup(calendar.context.identity);
      expect(saved.status === 'saved').toBe(status === 'completed');
      if (result.status === 'completed' && saved.status === 'saved') {
        expect(saved.report).toEqual(result.report);
        const body = dailyReportPresentation(saved)
          .sections.map(item => item.content)
          .join(' ');
        expect(body).toContain('열량 300 kcal');
        expect(body).not.toContain('08:00 아침: 합성 메뉴');
        expect(
          dailyReportSupplementDisplayRows(saved.context, saved.report),
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              text: expect.stringContaining('08:00 아침: 합성 메뉴'),
            }),
          ]),
        );
        const sent = JSON.stringify(generate.mock.calls[0]?.[0]);
        expect(sent).toContain('합성 메뉴');
        expect(sent).not.toMatch(
          /300 kcal|energyKcal|localNutrition|synthetic-nutrition-citation/,
        );
      }
    });
  },
);
