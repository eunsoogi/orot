import '../../../../test-support/mocks/memoryDatabase';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import * as civilTime from '../../../i18n/civilTime';
import {
  coverageWindow,
  putCoverageRecords,
  seedCoverageRecords,
} from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { prepareReportDatabase } from '../testSupport/dailyReportFailureStageFixtures';
import { runExternalPattern } from '../testSupport/externalPatternRun';
import {
  earlyMorning,
  expectAppWords,
  putWeightAt,
  repeatedSymptomTime,
  repeatedWeightTime,
  seedEarlyMorningSymptom,
  seedEarlyMorningWeight,
} from '../testSupport/earlyMorningRecords';
import { runDailySummary } from '../testSupport/dailySummaryRun';
import { visitQuestionRun } from '../testSupport/externalVisitRun';
import {
  askAboutHealth,
  healthQuestions,
} from '../testSupport/healthQuestionRun';
import { createReportModel, reportRoutes } from '../testSupport/reportRoutes';
import { pairRows } from '../../../../test-support/pairRows';

connectResponsesAccount();
beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
  // Nine hours ahead of UTC, wherever this test runs.
  jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue('Asia/Seoul');
});
afterEach(() => jest.restoreAllMocks());

const kinds = Object.keys(healthQuestions) as (keyof typeof healthQuestions)[];
/** Tool results and questions. The declared tools name ISO arguments, so the
 * call that the model itself made repeats them. */
const evidenceOf = (body: string) => {
  const plain = body
    .replaceAll('\\', '')
    .replace(/"window":\{"fromInclusive":"[^}]*\}/gu, '');
  const from = plain.indexOf('health_context: ');
  expect(from).toBeGreaterThan(-1);
  return plain.slice(from, plain.indexOf('"coverage":', from) + 1 || undefined);
};

const cases = kinds.flatMap(kind =>
  (['short', 'dense'] as const).map(size => [kind, size] as const),
);

test.each(
  pairRows(cases, reportRoutes).map(([row, route]) => [...row, route] as const),
)(
  '%s with a %s record set shows the local time when %s repeats its material',
  (kind, size, route) =>
    withMigratedDatabase(async ({ database }) => {
      await seedCoverageRecords(database, size);
      await seedEarlyMorningSymptom(database);
      const { outcome, bodies } = await askAboutHealth(
        database,
        route,
        kind,
        coverageWindow(size),
        repeatedSymptomTime,
      );
      expect(outcome).toMatchObject({ status: 'answer' });
      const sent = bodies.at(-1)!;
      expect(sent).toContain(earlyMorning.shown);
      expect(sent).toContain('회/분');
      expect(sent).not.toContain(earlyMorning.instant);
      expectAppWords(evidenceOf(sent));
      const { answer } = outcome as { answer: string };
      expect(answer).toContain(`${earlyMorning.shown}에 기록된 증상`);
      expect(answer).not.toContain('21:19');
    }),
);

const sized = pairRows(['short', 'dense'] as const, reportRoutes);

test.each(sized)(
  'with a %s record set a visit question of %s shows the local time it repeats',
  async (size, route) => {
    const { fromInclusive, toExclusive, timeZone } = coverageWindow(size);
    const { bodies, saved } = await visitQuestionRun(route, {
      window: { fromInclusive, toExclusive, timeZone },
      seed: async records => {
        await putCoverageRecords(records, size);
        await putWeightAt(records, earlyMorning.instant);
      },
      rationale: body => `${repeatedWeightTime(body)} 함께 확인해요.`,
    });
    expect(bodies.at(-1)).toContain(earlyMorning.shown);
    expect(bodies.at(-1)).toContain('회/분');
    expectAppWords(evidenceOf(bodies.at(-1)!));
    expect(saved).toContain(`${earlyMorning.shown}에 잰 체중`);
    expect(saved).not.toContain('21:19에');
  },
);

test.each(sized)(
  'with a %s record set a Daily Summary of %s gives and keeps the local time',
  async (size, route) => {
    const { toExclusive, timeZone } = coverageWindow(size);
    let given = '';
    const { report, reopened } = await runDailySummary(route, {
      day: { localDate: '2026-12-23', timeZone, now: toExclusive },
      seed: async database => {
        await seedCoverageRecords(database, size);
        await seedEarlyMorningWeight(database);
      },
      value: facts => {
        given = facts.map(({ text }) => text).join('\n');
        const weight = facts.find(({ text }) =>
          text.includes(String(earlyMorning.kilograms)),
        )!;
        return { indexes: [weight.index] };
      },
    });
    expect(given).toContain(earlyMorning.shown);
    expectAppWords(given);
    const shown = report.observations.map(({ text }) => text).join('\n');
    expect(shown).toContain(earlyMorning.shown);
    expectAppWords(shown);
    expect(reopened).toEqual(report);
  },
);

test.each(sized)(
  'with a %s record set Health Pattern Finder of %s reads the local time and shows no stored time',
  async (size, route) => {
    const { timeZone } = coverageWindow(size);
    const model = await createReportModel(route, (_body, index) =>
      index
        ? JSON.stringify({
            type: 'result',
            value: { presentation: 'no-meaningful-difference' },
          })
        : {
            id: 'pattern-read',
            name: appDataReads.health,
            arguments: { topics: ['measurements', 'activity', 'sleep'] },
          },
    );
    const f = openFinalSaveSqlite(true);
    try {
      await prepareReportDatabase(f.database);
      await seedCoverageRecords(f.database, size);
      const { result } = await runExternalPattern(
        f.database,
        model,
        { readHealthContext: createHealthContextReader(f.database) },
        {
          window: {
            fromInclusive: '2026-11-24T15:00:00.000Z',
            toExclusive: '2026-12-22T15:00:00.000Z',
            timeZone,
          },
          plan: healthPatternPlanFor(
            'asleep-duration',
            'asleep-duration',
            'same_civil_day',
            'weekday_vs_weekend_observed',
          )!,
        },
      );
      expect(result).toMatchObject({ status: 'no-meaningful-difference' });
      expect(model.bodies).toHaveLength(2);
      // Its answer is only the name of a layout, so the times in the source
      // references of this request reach no person. The material is worded.
      const evidence = evidenceOf(model.bodies[1]!).replace(
        /"effectiveTime":"[^"]*"/gu,
        '',
      );
      expect(evidence).toContain('2026년 12월 23일 00:00');
      expect(evidence).toContain('걸음');
      expectAppWords(evidence);
      // The sentences on the screen, without the references to the sources.
      const shown = Object.values(result).filter(
        value => typeof value === 'string',
      );
      expect(shown.length).toBeGreaterThan(3);
      expectAppWords(shown.join('\n'));
    } finally {
      f.close();
    }
  },
);
