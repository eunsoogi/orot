import '../../../../test-support/mocks/memoryDatabase';
import type { SqlDatabase } from '@orot/storage';
import { materialConceptWord } from '../materialWords';
import { createRecordRepository } from '@orot/storage';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import * as composition from '../dailyReportAnalysis';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import {
  runDailySummary,
  type DailyFact,
} from '../testSupport/dailySummaryRun';
import { possibility } from '../testSupport/externalReportRuns';
import { reportRoutes } from '../testSupport/reportRoutes';
import { pairRows } from '../../../../test-support/pairRows';

connectResponsesAccount();
beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
});
afterEach(() => jest.restoreAllMocks());

const at = (time: string) => ({
  effectiveAt: `2035-01-01T${time}:00Z`,
  recordedAt: `2035-01-01T${time}:00Z`,
  ingestedAt: `2035-01-01T${time}:00Z`,
});
const workout = {
  ...reportObservation,
  ...at('00:30'),
  id: 'synthetic-workout',
  concept: 'workout_duration',
  endedAt: '2035-01-01T01:30:00Z',
  value: { kind: 'quantity' as const, amount: 60, unit: 'min' },
  workout: { activityType: 37, activityName: 'running' },
};
const put =
  (...records: object[]) =>
  async (database: SqlDatabase) => {
    for (const record of records)
      await createRecordRepository(database).put(
        'health_observation',
        record as typeof reportObservation,
      );
  };
const factOf = (facts: readonly DailyFact[], concept: string) => {
  const fact = facts.find(({ text }) => text.includes(concept));
  if (!fact) throw new Error(`No fact for ${concept}`);
  return fact.index;
};
const chooseHeartRate = (facts: readonly DailyFact[]) => ({
  indexes: [factOf(facts, materialConceptWord('heart_rate'))],
});
/** The measurement at 01:00 lies inside the workout from 00:30 to 01:30. */
const sentence = {
  section: 'model',
  text: '심박을 측정한 시각(01:00)은 기록된 운동 구간(00:30–01:30)에 들어 있어요.',
  sourceReferences: [
    { source: 'health_observation', recordId: reportObservation.id },
    { source: 'health_observation', recordId: workout.id },
  ],
};
const removedLine = 'AI가 바로 앞의 안내를 선택할 때 함께 참고한 기록이에요.';

describe.each(reportRoutes)('Daily Summary with %s', route => {
  test('asks for no analysis, and one that arrives anyway changes nothing', async () => {
    const run = (extra: object) =>
      runDailySummary(route, {
        seed: put(workout),
        value: facts => ({ ...chooseHeartRate(facts), ...extra }),
      });
    const chosen = await run({});
    expect(chosen.bodies).toHaveLength(1);
    expect(chosen.bodies[0]).toContain('indexes');
    expect(chosen.bodies[0]).not.toMatch(
      /analysis|interpretation|guidanceIndex/iu,
    );
    for (const analysis of [
      null,
      [],
      [
        {
          kind: 'interpretation',
          text: '운동 때문에 심박이 올랐어요.',
          evidenceIndexes: [0],
        },
        { kind: 'action', guidanceIndex: 0, evidenceIndexes: [0] },
      ],
      [{ kind: 'unknown' }],
    ]) {
      const answered = await run({ analysis });
      expect(answered.bodies).toHaveLength(1);
      expect(answered.report).toEqual(chosen.report);
      expect(answered.reopened).toEqual(chosen.report);
    }
  });

  test('says once that a chosen heart rate was measured during a workout', async () => {
    const { report, reopened } = await runDailySummary(route, {
      seed: put(workout),
      value: chooseHeartRate,
    });
    for (const { supportedContext } of [report, reopened])
      expect(supportedContext.filter(item => item.section === 'model')).toEqual(
        [sentence],
      );
  });

  test('lists no further sources under an action, and an earlier report keeps that line', async () => {
    const pressure = {
      ...reportObservation,
      ...at('02:00'),
      id: 'synthetic-pressure',
      concept: 'blood_pressure_systolic',
      value: { kind: 'quantity' as const, amount: 140, unit: 'mmHg' },
    };
    const earlierLine = {
      section: 'model' as const,
      text: removedLine,
      sourceReferences: [
        { source: 'health_observation', recordId: reportObservation.id },
      ],
    };
    const options: Parameters<typeof runDailySummary>[1] = {
      seed: put(pressure),
      value: facts => ({
        indexes: [
          factOf(facts, materialConceptWord('blood_pressure_systolic')),
        ],
        analysis: [
          {
            kind: 'action',
            guidanceIndex: factOf(facts, '재확인'),
            evidenceIndexes: facts.map(({ index }) => index),
          },
        ],
      }),
    };
    const { report } = await runDailySummary(route, options);
    expect(JSON.stringify(report)).not.toContain(removedLine);
    const advice = report.supportedContext.filter(({ text }) =>
      text.includes('재확인'),
    );
    expect(advice).toHaveLength(1);
    expect(advice[0]!.sourceReferences).toEqual([
      { source: 'health_observation', recordId: pressure.id },
    ]);
    // An earlier version of the app wrote the line into the report that it saved.
    const compose = composition.dailyReportAnalysis;
    jest
      .spyOn(composition, 'dailyReportAnalysis')
      .mockImplementation((...args) => [...compose(...args), earlierLine]);
    const earlier = await runDailySummary(route, options);
    expect(earlier.reopened).toEqual(earlier.report);
    expect(earlier.reopened.supportedContext).toContainEqual(earlierLine);
  });

  test('a Disease Possibility of the largest recorded size completes without a further request', async () => {
    const usual = await possibility(route, 'short');
    // The largest recorded report held 641 output tokens, here at 4 bytes per token.
    const part = 'Synthetic reported observation in detail. ';
    const long = part.repeat(Math.ceil((641 * 4) / 5 / part.length)).trim();
    const large = {
      observations: `${long} A`,
      explanations: `${long} B`,
      evidence: `${long} C`,
      unknowns: `${long} D`,
      nextSteps: `${long} E`,
    };
    expect(JSON.stringify(large).length).toBeGreaterThan(641 * 4);
    expect(await possibility(route, 'short', undefined, undefined, large)).toBe(
      usual,
    );
  });
});

const silent: readonly (readonly [
  string,
  readonly object[],
  (facts: readonly DailyFact[]) => object,
])[] = [
  [
    'the measurement lies outside the workout',
    [{ ...workout, ...at('02:00'), endedAt: '2035-01-01T03:00:00Z' }],
    chooseHeartRate,
  ],
  [
    'the measurement was taken minutes after the workout ended',
    [{ ...workout, ...at('00:20'), endedAt: '2035-01-01T00:55:00Z' }],
    chooseHeartRate,
  ],
  [
    'the chosen value sums up several measurements',
    [workout, { ...reportObservation, ...at('01:10'), id: 'synthetic-second' }],
    chooseHeartRate,
  ],
  [
    'the measurement was not chosen',
    [workout],
    facts => ({
      indexes: [factOf(facts, materialConceptWord('workout_duration'))],
    }),
  ],
  [
    'another value exists for the same moment',
    [
      workout,
      {
        ...reportObservation,
        id: 'synthetic-conflict',
        value: { ...reportObservation.value, amount: 99 },
      },
    ],
    chooseHeartRate,
  ],
];
test.each(
  pairRows(silent, reportRoutes).map(
    ([row, route]) => [...row, route] as const,
  ),
)(
  'says nothing about a workout when %s: %s',
  async (_, records, value, route) => {
    const { report } = await runDailySummary(route, {
      seed: put(...records),
      value,
    });
    expect(
      report.supportedContext.filter(item => item.section === 'model'),
    ).toEqual([]);
  },
);
