import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import * as activity from '../../../healthEvidence/healthContext/dailyReportActivityCoverage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { t } from '../../../i18n';
import { dailyReportEmptyActivity } from '../dailyReportEmptyActivity';
import {
  dailyReportVisibleSourceErrors,
  dailyReportPresentation,
} from '../conversationDailyReportText';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { materialConceptWord } from '../materialWords';

const failure = {
  source: 'local_sleep_records',
  status: 'failed' as const,
  lastAttemptAt: '2035-01-01T11:00:00Z',
  syncStatus: 'retryable' as const,
  limitationCodes: ['source_query_failed'],
};

describe.each(['generated', 'stored'] as const)('%s sleep failure', surface => {
  describe.each([true, false])('checked-empty workout: %s', emptyWorkout => {
    test.each([
      '수면 기록 조회에 실패해 수면을 했는지 알 수 없어요.',
      '수면 기록 조회에 실패해 수면을 했는지, 기록으로는 알 수 없어요.',
    ])('keeps %s', async text => {
      // Inject only the source status. Use the real snapshot, validation,
      // persistence and readback for both combinations of independent sources.
      const original = activity.emptyDailyActivityCoverage;
      const coverage = jest
        .spyOn(activity, 'emptyDailyActivityCoverage')
        .mockImplementation((values, cutoff) => [
          failure,
          ...original(values, cutoff).filter(
            item => emptyWorkout && item.source === 'local_workout_records',
          ),
        ]);
      const connection = openSqliteTestDatabase(':memory:');
      const native = calendarFixture();
      native.revoke();
      try {
        const { database } = connection;
        await prepareBorrowedDatabase(database);
        const steps = HealthObservationSchema.parse({
          ...calendarTestObservation,
          id: 'steps-phone',
          concept: 'step_count',
          value: { kind: 'quantity', amount: 80, unit: 'count' },
        });
        await createRecordRepository(database).put('health_observation', steps);
        const { run, generate } = calendarReportService(database, native);
        generate.mockImplementation(async request => {
          const { facts } = JSON.parse(
            (request.messages[1] as { content: string }).content,
          );
          const index = facts.findIndex(
            (fact: { role: string; text: string }) =>
              fact.role === 'evidence' &&
              fact.text.includes(materialConceptWord('step_count')),
          );
          expect(index).toBeGreaterThanOrEqual(0);
          return {
            ok: true,
            value: {
              text: encodeDailyGraphResult({
                indexes: [index],
                analysis:
                  surface === 'generated'
                    ? [
                        {
                          kind: 'interpretation',
                          text,
                          evidenceIndexes: [index],
                        },
                      ]
                    : [],
              }),
              toolCalls: [],
              finishReason: 'complete',
            },
          };
        });
        const result = await run(calendarTestRequest());
        if (result.status !== 'completed')
          throw new Error(JSON.stringify(result));
        expect(generate).toHaveBeenCalledTimes(1);
        const storage = createDailyReportStorage(database, native.read);
        const initial = await storage.lookup(result.context.identity);
        if (initial.status !== 'saved') throw new Error(initial.status);
        const claim = {
          section: 'model' as const,
          text: t('dailyReport.analysis.generated', { text }),
          sourceReferences: [
            { source: 'health_observation', recordId: steps.id },
          ],
        };
        if (surface === 'stored') {
          await expect(
            storage.save({
              runId: 'sleep-failure-revision',
              context: initial.context,
              lineage: initial.lineage,
              mode: { kind: 'revise', expectedRunId: initial.runId },
              result: {
                status: 'completed',
                report: {
                  ...initial.report,
                  supportedContext: [...initial.report.supportedContext, claim],
                },
              },
            }),
          ).resolves.toMatchObject({ status: 'saved' });
        }
        const saved = await storage.lookup(
          result.context.identity,
          undefined,
          'overview-presentation',
        );
        if (saved.status !== 'saved') throw new Error(saved.status);
        expect(saved.runId).toBe(
          surface === 'stored' ? 'sleep-failure-revision' : initial.runId,
        );
        expect(saved.report.coverage).toContainEqual(failure);
        expect(dailyReportEmptyActivity(saved.report.coverage)).toEqual(
          emptyWorkout ? ['기록된 운동: 0회'] : [],
        );
        // A typed failed read is a source-coverage notice, never a model
        // claim cited to the unrelated measured step count.
        const failureNotice = '수면 기록: 확인 실패';
        expect(dailyReportVisibleSourceErrors(saved)).toContain(failureNotice);
        const sections = dailyReportPresentation(saved).sections;
        const coverageSection = sections.find(
          section => section.title === t('dailyReport.coverage.attention'),
        );
        expect(coverageSection?.content).toContain(failureNotice);
        expect(coverageSection?.evidenceCount).toBeUndefined();
        expect(
          sections.some(section => section.content.includes(claim.text)),
        ).toBe(false);
        if (surface === 'generated') {
          expect(saved.report.supportedContext).toEqual(
            result.report.supportedContext,
          );
          expect(
            saved.report.supportedContext.filter(
              item => item.section === 'model',
            ),
          ).toEqual([]);
        }
      } finally {
        coverage.mockRestore();
        connection.close();
      }
    });
  });
});
