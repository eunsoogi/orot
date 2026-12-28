import { healthPatternPlanFor } from '../../healthEvidence/healthContext/healthPatternCatalog';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import {
  presentOwnedHealthPattern,
  presentSavedHealthPattern,
} from './healthPatternResultPresentation';
import { savedAnswerText } from './healthPatternWeekpartRule';

test('a meal result states the day rule and only the difference, live and reopened', () => {
  const plan = healthPatternPlanFor(
    'last-recorded-meal-clock',
    'bedtime-clock',
    'same_night',
    'earlier_vs_later_observed',
  )!;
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
    outcomeDifference: 60,
    worthwhileDifference: 30,
    // 00:30, on the evening the meal belongs to.
    exposureSplit: 24 * 60 + 30,
    lower: { mean: 660, count: 4 },
    upper: { mean: 720, count: 4 },
  })!;
  const live = presentOwnedHealthPattern(
    { plan, question: healthPatternQuestion(plan) },
    4,
    { status: saved.status, comparison: saved, references: [] },
  )!;
  const reopened = presentSavedHealthPattern(saved)!;
  expect(live.rule).toBe(
    '마지막 식사 기록 시각: 00:30보다 이른 기록과 늦은 기록을 비교했어요. 자정이 지나도 잠들기 전에 먹은 식사는 전날 식사로 봤어요.',
  );
  expect(reopened.rule).toBe(live.rule);
  const shown = [live.statement, live.comparison, live.rule].join(' ');
  expect(shown).toContain('1시간 0분');
  expect(shown).not.toMatch(/뜻하지 않|때문|원인|진단|치료|약/u);
  expect(savedAnswerText({ answer: live.rule, healthPattern: saved })).toBe(
    live.rule,
  );
});
