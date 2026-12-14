import { healthPatternPlanFor } from '../../healthEvidence/healthContext/healthPatternCatalog';
import { splitObservedHealthPattern } from '../../healthEvidence/healthContext/healthPatternComparison';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import {
  presentOwnedHealthPattern,
  presentSavedHealthPattern,
} from './healthPatternResultPresentation';

test.each([
  ['workout-start-clock', 391, '06:31과 06:32 사이'],
  ['bedtime-clock', 719, '23:59과 00:00 사이'],
] as const)(
  'shows the exact median between adjacent %s minutes live and saved',
  (metric, minute, boundary) => {
    const plan = healthPatternPlanFor(
      metric,
      'systolic-pressure',
      'following_civil_day',
      'earlier_vs_later_observed',
    );
    if (!plan) throw Error('Missing exact timing comparison');
    const split = splitObservedHealthPattern(
      [-2, -1, 0, 1, 2, 3].map(offset => ({ exposure: minute + offset })),
    );
    if (!split) throw Error('Missing two groups');
    expect(split.upper[0]?.exposure).toBe(minute + 1);
    const result = decodeSavedHealthPattern({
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
      exposureSplit: split.split,
      lower: { mean: 110, count: split.lower.length },
      upper: { mean: 120, count: split.upper.length },
    });
    if (!result) throw Error('Missing saved timing comparison');
    const live = presentOwnedHealthPattern(
      { plan, question: healthPatternQuestion(plan) },
      4,
      { status: result.status, comparison: result, references: [] },
    );
    const saved = presentSavedHealthPattern(result);
    for (const shown of [live, saved]) {
      expect(shown?.rule).toContain(
        boundary + '를 기준으로 이른 기록과 늦은 기록',
      );
      expect(shown?.rule).toContain('차이의 원인이나 진단을 뜻하지 않아요.');
      expect(shown?.comparison).toContain('110 mmHg');
    }
  },
);
