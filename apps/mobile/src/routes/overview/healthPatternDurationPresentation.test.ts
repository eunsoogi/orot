import {
  healthPatternPlanFor,
  recordedSleepPlan,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  decodeSavedHealthPattern,
  type SavedHealthPattern,
} from '../../storage/savedHealthPattern';
import { savedHealthPattern as savedFixture } from '../../storage/testSupport/savedHealthPatternFixture';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import {
  presentOwnedHealthPattern,
  presentSavedHealthPattern,
} from './healthPatternResultPresentation';
import { savedAnswerText } from './healthPatternWeekpartRule';

/** Both display paths format numeric receipts; neither can rewrite them. */
function presentBoth(plan: HealthPatternPlan, input: SavedHealthPattern) {
  const saved = decodeSavedHealthPattern(input);
  if (!saved) throw Error('Missing valid duration receipt');
  const before = JSON.stringify(saved);
  const live = presentOwnedHealthPattern(
    { plan, question: healthPatternQuestion(plan) },
    4,
    { status: saved.status, comparison: saved, references: [] },
  );
  const reopened = presentSavedHealthPattern(saved);
  expect(JSON.stringify(saved)).toBe(before);
  if (!live || !reopened) throw Error('Missing displayed duration receipt');
  return [live, reopened];
}

function compare(
  plan: HealthPatternPlan,
  exposureSplit: number,
  lower: number,
  upper: number,
) {
  return presentBoth(plan, {
    ...savedFixture,
    planId: plan.id,
    exposureSplit,
    lower: { mean: lower, count: 4 },
    upper: { mean: upper, count: 4 },
    outcomeDifference: upper - lower,
    worthwhileDifference: 1,
  });
}

test.each([
  [409.57, '6시간 50분'],
  [39.57, '40분'],
  [59.57, '1시간 0분'],
] as const)(
  'observed sleep %s minutes rounds only its displayed duration',
  (minutes, text) => {
    const saved = {
      version: 2,
      planId: recordedSleepPlan.id,
      window: savedFixture.window,
      status: 'ready',
      presentation: 'observed-average',
      observed: { mean: minutes * 60, count: 1 },
    } as const;
    for (const shown of presentBoth(recordedSleepPlan, saved)) {
      expect(shown.statement).toBe(
        '기록이 있는 밤에는 평균 ' + text + ' 잤어요.',
      );
      expect(shown.comparison).toBe('기록이 있는 밤 평균 ' + text);
      expect(shown.comparisonRepeatsStatement).toBe(true);
    }
    // Text saved by an earlier build is not parsed and reformatted on display.
    const answer = '기록이 있는 밤에는 평균 409.6분 잤어요.';
    expect(savedAnswerText({ answer, healthPattern: saved })).toBe(answer);
    expect(saved.observed.mean).toBe(minutes * 60);
  },
);

const durationMetrics = [
  ['asleep-duration', 60, 'same_night'],
  ['deep-sleep-duration', 60, 'same_night'],
  ['rem-sleep-duration', 60, 'same_night'],
  ['workout-active-minutes', 1, 'same_civil_day'],
  ['workout-elapsed-minutes', 1, 'same_civil_day'],
] as const;

for (const [metric, scale, alignment] of durationMetrics) {
  test.each([1, -1] as const)(
    metric + ' compares duration in hours and minutes, direction %i',
    direction => {
      const plan = healthPatternPlanFor(
        'steps',
        metric,
        alignment,
        'lower_vs_upper_observed',
      );
      if (!plan) throw Error('Missing real duration comparison');
      const shorter = 39.57 * scale;
      const longer = 409.57 * scale;
      const lower = direction > 0 ? shorter : longer;
      const upper = direction > 0 ? longer : shorter;
      const groups =
        direction > 0
          ? '낮은 그룹 40분, 높은 그룹 6시간 50분'
          : '낮은 그룹 6시간 50분, 높은 그룹 40분';
      for (const shown of compare(plan, 4000, lower, upper)) {
        expect(shown.statement).toBe(
          '높은 그룹의 평균이 낮은 그룹보다 6시간 10분 ' +
            (direction > 0 ? '높았어요.' : '낮았어요.'),
        );
        expect(shown.comparison).toBe(groups);
      }
    },
  );
  test(metric + ' duration split also uses the shared duration display', () => {
    const plan = healthPatternPlanFor(
      metric,
      'systolic-pressure',
      'following_civil_day',
      'lower_vs_upper_observed',
    );
    if (!plan) throw Error('Missing real duration exposure');
    for (const shown of compare(plan, 409.57 * scale, 110, 120)) {
      expect(shown.rule).toBe('기록을 6시간 50분 기준으로 나눠 비교했어요.');
      // The non-duration quantity and its direction retain the original copy.
      expect(shown.statement).toBe(
        '높은 그룹의 평균이 낮은 그룹보다 10 mmHg 높았어요.',
      );
      expect(shown.comparison).toBe('낮은 그룹 110 mmHg, 높은 그룹 120 mmHg');
    }
  });
}

test.each([1, -1] as const)(
  'clock difference uses duration formatting without changing either clock, direction %i',
  direction => {
    const plan = healthPatternPlanFor(
      'last-recorded-meal-clock',
      'bedtime-clock',
      'same_night',
      'earlier_vs_later_observed',
    );
    if (!plan) throw Error('Missing real meal clock comparison');
    const early = 660;
    const late = 750.25;
    for (const shown of compare(
      plan,
      24 * 60 + 30.5,
      direction > 0 ? early : late,
      direction > 0 ? late : early,
    )) {
      expect(shown.statement).toBe(
        '늦은 그룹의 평균 시각이 이른 그룹보다 1시간 30분 ' +
          (direction > 0 ? '늦었어요.' : '빨랐어요.'),
      );
      expect(shown.comparison).toBe(
        direction > 0
          ? '이른 그룹 23:00, 늦은 그룹 00:30'
          : '이른 그룹 00:30, 늦은 그룹 23:00',
      );
      expect(shown.rule).toBe(
        '마지막 식사 기록 시각: 00:30과 00:31 사이를 기준으로 이른 기록과 늦은 기록을 비교했어요. 자정이 지나도 잠들기 전에 먹은 식사는 전날 식사로 봤어요.',
      );
    }
  },
);
