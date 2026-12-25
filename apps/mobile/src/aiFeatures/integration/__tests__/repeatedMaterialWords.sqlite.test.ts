import '../../../../test-support/mocks/memoryDatabase';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import * as civilTime from '../../../i18n/civilTime';
import {
  coverageWindow,
  seedCoverageRecords,
} from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { prepareReportDatabase } from '../testSupport/dailyReportFailureStageFixtures';
import {
  runExternalPattern,
  seedPatternDays,
} from '../testSupport/externalPatternRun';
import {
  earlyMorning,
  expectAppWords,
  putWeightAt,
  repeatedSymptomTime,
  repeatedWeightTime,
  seedEarlyMorningSymptom,
} from '../testSupport/earlyMorningRecords';
import { runDailySummary } from '../testSupport/dailySummaryRun';
import { visitQuestionRun } from '../testSupport/externalVisitRun';
import {
  askAboutHealth,
  healthQuestions,
} from '../testSupport/healthQuestionRun';
import { createReportModel, reportRoutes } from '../testSupport/reportRoutes';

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
/** Tool results and questions; the declared tools name ISO arguments. */
const evidenceOf = (body: string) => {
  const plain = body.replaceAll('\\', '');
  const from = plain.indexOf('health_context: ');
  expect(from).toBeGreaterThan(-1);
  return plain.slice(from, plain.indexOf('"coverage":', from) + 1 || undefined);
};

const cases = kinds.flatMap(kind =>
  (['short', 'dense'] as const).map(size => [kind, size] as const),
);

describe.each(cases)('%s with a %s record set', (kind, size) => {
  test.each(reportRoutes)(
    'shows the local time when %s repeats its material',
    route =>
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
});

test.each(reportRoutes)(
  'a visit question of %s shows the local time it repeats',
  async route => {
    const { bodies, saved } = await visitQuestionRun(route, {
      window: {
        fromInclusive: '2026-09-30T15:00:00Z',
        toExclusive: '2026-10-04T15:00:00Z',
        timeZone: 'Asia/Seoul',
      },
      seed: records => putWeightAt(records, '2026-10-02T21:19:00.000Z'),
      rationale: body => `${repeatedWeightTime(body)} 함께 확인해요.`,
    });
    expect(bodies.at(-1)).toContain('2026년 10월 3일 06:19');
    expect(bodies.at(-1)).not.toContain('T21:19');
    expect(saved).toContain('2026년 10월 3일 06:19에 잰 체중');
    expect(saved).not.toContain('21:19에');
  },
);

test.each(reportRoutes)(
  'a Daily Summary of %s gives and keeps the local time',
  async route => {
    let given = '';
    const { report, reopened } = await runDailySummary(route, {
      seed: database =>
        putWeightAt(
          createRecordRepository(database),
          '2035-01-01T10:19:00.000Z',
        ),
      value: facts => {
        const weight = facts.find(({ text }) =>
          text.includes(String(earlyMorning.kilograms)),
        )!;
        given = weight.text;
        return { indexes: [weight.index] };
      },
    });
    expect(given).toContain('2035년 1월 1일 19:19');
    expectAppWords(given);
    const shown = report.observations.map(({ text }) => text).join('\n');
    expect(shown).toContain('2035년 1월 1일 19:19');
    expectAppWords(shown);
    expect(reopened).toEqual(report);
  },
);

test.each(reportRoutes)(
  'Health Pattern Finder of %s reads the local time and shows no stored time',
  async route => {
    const model = await createReportModel(route, (_body, index) =>
      index
        ? JSON.stringify({
            type: 'result',
            value: { presentation: 'difference-first' },
          })
        : {
            id: 'pattern-read',
            name: appDataReads.health,
            arguments: { topics: ['measurements'] },
          },
    );
    const f = openFinalSaveSqlite(true);
    try {
      await prepareReportDatabase(f.database);
      await seedPatternDays(f.database, 10);
      const { result } = await runExternalPattern(f.database, model, {
        readHealthContext: createHealthContextReader(f.database),
      });
      expect(result).toMatchObject({ status: 'ready' });
      expect(model.bodies).toHaveLength(2);
      expectAppWords(evidenceOf(model.bodies[1]!));
      expect(JSON.stringify(result)).not.toMatch(/count\/min/u);
    } finally {
      f.close();
    }
  },
);
