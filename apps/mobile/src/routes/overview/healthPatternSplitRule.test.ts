import { healthPatternPlanFor } from '../../healthEvidence/healthContext/healthPatternCatalog';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternAnswerParagraphs } from './healthPatternAnswerParagraphs';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import {
  presentOwnedHealthPattern,
  presentSavedHealthPattern,
} from './healthPatternResultPresentation';
import { savedAnswerText } from './healthPatternWeekpartRule';

test.each([
  [
    ['body-mass', 'systolic-pressure', 'lower_vs_upper_observed'],
    70,
    '기록을 70 kg 기준으로 나눠 비교했어요.',
    ' 원인이나 진단을 뜻하지 않아요.',
  ],
  [
    ['workout-start-clock', 'systolic-pressure', 'earlier_vs_later_observed'],
    480,
    '첫 운동 시작 시각: 08:00보다 이른 기록과 늦은 기록을 비교했어요.',
    ' 차이의 원인이나 진단을 뜻하지 않아요.',
  ],
  [
    ['steps', 'workout-sessions', 'lower_vs_upper_observed'],
    4000,
    '관찰 기록을 4,000걸음 기준으로 나눴어요. 걸음 수에는 운동 중 걸음이 포함될 수 있어요.',
    ' 차이의 원인을 뜻하지 않아요.',
  ],
  [
    ['workout-start-clock', 'steps', 'earlier_vs_later_observed'],
    480,
    '첫 운동 시작 시각: 08:00보다 이른 기록과 늦은 기록을 비교했어요. 걸음 수에는 운동 중 걸음이 포함될 수 있어요.',
    ' 차이의 원인을 뜻하지 않아요.',
  ],
] as const)(
  'a %j result says only how its records were split, live and reopened',
  ([exposure, outcome, group], exposureSplit, rule, removed) => {
    const plan = healthPatternPlanFor(
      exposure,
      outcome,
      'same_civil_day',
      group,
    );
    if (!plan) throw Error('Missing comparison');
    const saved = decodeSavedHealthPattern({
      version: 1,
      planId: plan.id,
      window: {
        fromInclusive: '2035-01-01T00:00:00Z',
        toExclusive: '2035-01-29T00:00:00Z',
        timeZone: 'UTC',
      },
      status: 'ready',
      presentation: 'group-comparison',
      outcomeDifference: 10,
      worthwhileDifference: 5,
      exposureSplit,
      lower: { mean: 110, count: 4 },
      upper: { mean: 120, count: 4 },
    });
    if (!saved) throw Error('Missing saved comparison');
    const live = presentOwnedHealthPattern(
      { plan, question: healthPatternQuestion(plan) },
      4,
      { status: saved.status, comparison: saved, references: [] },
    );
    const reopened = presentSavedHealthPattern(saved);
    if (!live || !reopened) throw Error('Missing presented comparison');
    expect(live.rule).toBe(rule);
    expect(reopened.rule).toBe(rule);

    const current = healthPatternAnswerParagraphs(live).join('\n\n');
    const row = Object.freeze({
      answer: current + removed,
      healthPattern: saved,
    });
    expect(savedAnswerText(row)).toBe(current);
    expect(row.answer).toBe(current + removed);
    expect(savedAnswerText({ ...row, answer: current })).toBe(current);
    // Other text keeps its words, even when it repeats the same sentence.
    for (const untouched of [
      { answer: row.answer },
      { ...row, partial: true as const },
      { ...row, answer: row.answer + '\n\n뒤 문단' },
    ])
      expect(savedAnswerText(untouched)).toBe(untouched.answer);
  },
);
