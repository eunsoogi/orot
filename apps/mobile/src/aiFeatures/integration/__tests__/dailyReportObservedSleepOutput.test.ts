import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { t } from '../../../i18n';
import { dailyReportEmptyActivity } from '../dailyReportEmptyActivity';
import { dailyReportMainClaims } from '../dailyReportFocus';
import { dailyReportPresentation } from '../conversationDailyReportText';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import {
  observedSleepComparison,
  observedSleepWordingCases,
} from '../testSupport/dailyReportObservedWordingCases';

// Exercise standalone provider sentences without a preceding sleep topic.
const cases = [
  ['measured sleep occurrence', '수면을 했는지 알 수 없어요.', ''],
  [
    'measured sleep occurrence with comma',
    '수면을 했는지, 기록으로는 알 수 없어요.',
    '',
  ],
  ...observedSleepWordingCases.map(
    ([name, caveat, expected]) =>
      [
        name,
        [observedSleepComparison, caveat].filter(Boolean).join(' '),
        expected,
      ] as const,
  ),
  [
    'residual 1',
    '기록된 운동은 0회예요. 실제로 운동을 안 했다는 뜻은 아니에요.',
    '기록된 운동은 0회예요.',
  ],
  [
    'residual 2',
    '기록된 수면은 3시간이에요. 얼마나 잤는지는 알 수 없어요.',
    '기록된 수면은 3시간이에요.',
  ],
  ['residual 3', '걸음 수가 집계에서 빠졌을 가능성이 있어요.', ''],
  [
    'residual 4',
    '기록된 수면 시간은 3시간이에요. 동기화되지 않았을 수 있어요.',
    '기록된 수면 시간은 3시간이에요.',
  ],
  ['residual 5', '운동을 하지 않았다는 뜻은 아니에요.', ''],
  [
    'residual 6',
    '운동 후 흉통이 심장 문제를 의미하지 않았다는 뜻은 아니에요.',
    '운동 후 흉통이 심장 문제를 의미하지 않았다는 뜻은 아니에요.',
  ],
] as const;

// A generated report drops every interpretation, whatever its wording, so one supported
// sentence shows it. Stored claims are filtered by their wording and keep every row.
describe.each([
  [
    'generated',
    cases.filter(([name]) => name === 'supported comparison context'),
  ],
  ['stored', cases],
] as const)('%s report', (surface, rows) => {
  test.each(rows)(
    'preserves observed sleep and checked-empty workouts with %s',
    async (_case, interpretation, expected) => {
      const native = calendarFixture();
      native.revoke();
      return withMigratedDatabase(async connection => {
        const { database } = connection;

        const records = createRecordRepository(database);
        // Core and deep intervals overlap for one hour on the same source.
        for (const [id, stage, from, to] of [
          ['synthetic-core', 'asleepCore', '02:00', '04:00'],
          ['synthetic-deep', 'asleepDeep', '03:00', '05:00'],
        ]) {
          const endedAt = `2035-01-01T${to}:00Z`;
          await records.put(
            'health_observation',
            HealthObservationSchema.parse({
              ...calendarTestObservation,
              id,
              concept: 'sleep',
              observationKind: 'other',
              effectiveAt: `2035-01-01T${from}:00Z`,
              endedAt,
              recordedAt: endedAt,
              ingestedAt: endedAt,
              value: { kind: 'text', text: stage },
            }),
          );
        }
        const duration = '기록된 수면 시간은 3시간 0분';
        const { run, generate, consent } = calendarReportService(
          database,
          native,
        );
        generate.mockImplementation(async request => {
          const { facts } = JSON.parse(
            (request.messages[1] as { content: string }).content,
          ) as { facts: { role: string; text: string }[] };
          const sleepIndex = facts.findIndex(
            fact => fact.role === 'evidence' && fact.text.includes(duration),
          );
          expect(sleepIndex).toBeGreaterThanOrEqual(0);
          expect(
            facts.filter(fact => fact.text.includes(duration)),
          ).toHaveLength(1);
          expect(facts.map(fact => fact.text).join(' ')).not.toContain(
            '기록된 수면 시간은 4시간 0분',
          );
          return {
            ok: true,
            value: {
              text: JSON.stringify({
                type: 'result',
                value: {
                  indexes: [sleepIndex],
                  analysis:
                    surface === 'stored'
                      ? []
                      : [
                          {
                            kind: 'interpretation',
                            text: interpretation,
                            evidenceIndexes: [sleepIndex],
                          },
                        ],
                },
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
        expect(generate.mock.calls[0]![0]).toEqual(
          consent.mock.calls[0]![0].payload,
        );
        let report = result.report;
        if (surface === 'stored') {
          const storage = createDailyReportStorage(database, native.read);
          const initial = await storage.lookup(result.context.identity);
          if (initial.status !== 'saved') throw new Error(initial.status);
          const runId = 'synthetic-direct-write';
          await expect(
            storage.save({
              runId,
              context: initial.context,
              lineage: initial.lineage,
              mode: { kind: 'revise', expectedRunId: initial.runId },
              result: {
                status: 'completed',
                report: {
                  ...initial.report,
                  supportedContext: [
                    ...initial.report.supportedContext,
                    {
                      section: 'model',
                      text: t('dailyReport.analysis.generated', {
                        text: interpretation,
                      }),
                      sourceReferences: dailyReportMainClaims(
                        initial.report.supportedContext,
                      ).find(claim => claim.text.includes(duration))!
                        .sourceReferences,
                    },
                  ],
                },
              },
            }),
          ).resolves.toMatchObject({ status: 'saved' });
          const saved = await storage.lookup(
            result.context.identity,
            undefined,
            'overview-presentation',
          );
          if (saved.status !== 'saved') throw new Error(saved.status);
          expect(saved.runId).toBe(runId);
          report = saved.report;
        }
        const measured = dailyReportMainClaims(report.supportedContext).filter(
          claim => claim.text.includes(duration),
        );
        expect(measured).toHaveLength(1);
        expect(measured[0]!.sourceReferences).toHaveLength(2);
        expect(
          new Set(measured[0]!.sourceReferences.map(ref => ref.recordId)),
        ).toEqual(new Set(['synthetic-core', 'synthetic-deep']));
        expect(dailyReportEmptyActivity(report.coverage)).toEqual([
          '기록된 운동: 0회',
        ]);
        const modelClaims = report.supportedContext.filter(
          claim => claim.section === 'model',
        );
        if (surface === 'generated') {
          const storage = createDailyReportStorage(database, native.read);
          const saved = await storage.lookup(
            result.context.identity,
            undefined,
            'overview-presentation',
          );
          if (saved.status !== 'saved') throw new Error(saved.status);
          expect(saved.report.supportedContext).toEqual(
            report.supportedContext,
          );
          const shown = dailyReportPresentation(saved).sections.find(section =>
            section.content.includes(duration),
          );
          expect(shown?.evidenceCount).toBe(2);
          // Raw interpretation text is not the observed sleep fact, even
          // when it repeats a valid duration or has a linked sleep record.
          expect(modelClaims).toHaveLength(0);
          return;
        }
        // Historical stored claims retain their existing read-time filtering.
        if (!expected) {
          expect(modelClaims).toHaveLength(0);
          return;
        }
        expect(modelClaims).toHaveLength(1);
        expect(modelClaims[0]!.sourceReferences).toEqual(
          measured[0]!.sourceReferences,
        );
        const expectedText = t('dailyReport.analysis.generated', {
          text: expected,
        });
        expect(modelClaims[0]!.text).toBe(expectedText);
      });
    },
  );
});
