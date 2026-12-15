import { savedAnswerText } from './healthPatternWeekpartRule';
import { healthPatternPlanFor } from '../../healthEvidence/healthContext/healthPatternCatalog';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import {
  presentOwnedHealthPattern,
  presentSavedHealthPattern,
} from './healthPatternResultPresentation';

const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-29T00:00:00Z',
  timeZone: 'UTC',
};
const stored = {
  version: 1,
  window,
  status: 'ready',
  presentation: 'group-comparison',
  outcomeDifference: 1200,
  worthwhileDifference: 500,
  exposureSplit: null,
  lower: { mean: 3800, count: 11 },
  upper: { mean: 5000, count: 6 },
};

test('the current and saved calendar comparison use actual weekdays and weekends, never a median split', () => {
  const plan = healthPatternPlanFor(
    'steps',
    'steps',
    'same_civil_day',
    'weekday_vs_weekend_observed',
  );
  if (!plan) throw Error('missing exact weekday plan');
  const saved = decodeSavedHealthPattern({ ...stored, planId: plan.id });
  if (!saved) throw Error('missing archived calendar comparison');
  expect(
    decodeSavedHealthPattern({
      ...stored,
      planId: plan.id,
      exposureSplit: 4400,
    }),
  ).toBeUndefined();
  const stock = healthPatternPlanFor(
    'steps',
    'body-mass',
    'same_civil_day',
    'lower_vs_upper_observed',
  );
  expect(
    decodeSavedHealthPattern({ ...stored, planId: stock?.id }),
  ).toBeUndefined();
  const live = presentOwnedHealthPattern(
    { plan, question: healthPatternQuestion(plan) },
    4,
    { status: 'ready', comparison: saved, references: [] },
  );
  const archive = presentSavedHealthPattern(saved);
  for (const result of [live, archive]) {
    expect(result?.question).toContain('평일과 주말');
    expect(result?.statement).toContain('주말 평균이 평일보다');
    expect(result?.comparison).toBe(
      '평일 평균 3,800걸음 (11일) · 주말 평균 5,000걸음 (6일)',
    );
    expect(result?.rule).toContain('월~금');
    expect(result?.rule).not.toMatch(/최소|원인|진단|4,400/u);
  }
  expect(live?.period).toBe('최근 4주');
  expect(archive?.period).not.toContain('최근');
});

test('archives one observed day per calendar group, but never an empty group', () => {
  const plan = healthPatternPlanFor(
    'steps',
    'steps',
    'same_civil_day',
    'weekday_vs_weekend_observed',
  );
  if (!plan) throw Error('missing weekday plan');
  const candidate = {
    ...stored,
    planId: plan.id,
    lower: { mean: 3800, count: 1 },
    upper: { mean: 5000, count: 1 },
  };
  const saved = decodeSavedHealthPattern(candidate);
  if (!saved) throw Error('missing archived single-day cohorts');
  expect(presentSavedHealthPattern(saved)?.comparison).toBe(
    '평일 평균 3,800걸음 (1일) · 주말 평균 5,000걸음 (1일)',
  );
  expect(
    decodeSavedHealthPattern({ ...candidate, upper: { mean: 0, count: 0 } }),
  ).toBeUndefined();
});

test('sleep clock labels make clear that weekday attribution uses sleep onset', () => {
  const plan = healthPatternPlanFor(
    'bedtime-clock',
    'bedtime-clock',
    'same_civil_day',
    'weekday_vs_weekend_observed',
  );
  if (!plan) throw Error('missing exact bedtime plan');
  const saved = decodeSavedHealthPattern({
    ...stored,
    planId: plan.id,
    outcomeDifference: 60,
    worthwhileDifference: 30,
    lower: { mean: 660, count: 5 },
    upper: { mean: 720, count: 5 },
  });
  if (!saved) throw Error('missing archived clock cohort');
  const result = presentSavedHealthPattern(saved);
  expect(result?.comparison).toBe(
    '평일 평균 23:00 (5일) · 주말 평균 00:00 (5일)',
  );
  expect(result?.statement).toContain('60분 늦었어요');
  expect(result?.rule).toContain('잠들기 시작한 날짜');
  expect(result?.rule).not.toMatch(/최소|원인|진단/u);
});

test('timing threshold names the exact exposure and notes that this is not a diagnosis', () => {
  const plan = healthPatternPlanFor(
    'workout-start-clock',
    'systolic-pressure',
    'following_civil_day',
    'earlier_vs_later_observed',
  );
  if (!plan) throw Error('missing exact workout-clock question');
  const result = presentOwnedHealthPattern(
    { plan, question: healthPatternQuestion(plan) },
    4,
    {
      status: 'ready',
      references: [],
      comparison: {
        planId: plan.id,
        exposureSplit: 480,
        outcomeDifference: 10,
        lower: { mean: 110, count: 3 },
        upper: { mean: 120, count: 3 },
      },
    },
  );
  expect(result?.rule).toContain('첫 운동 시작 시각: 08:00보다');
  expect(result?.rule).toContain('진단을 뜻하지 않아요');
  expect(result?.rule).not.toContain('운동 중 걸음');
});

test('only a valid matching receipt can reproject the exact archived trailing rule', () => {
  const plan = healthPatternPlanFor(
    'steps',
    'steps',
    'same_civil_day',
    'weekday_vs_weekend_observed',
  );
  if (!plan) throw Error('missing weekday plan');
  const ready = decodeSavedHealthPattern({ ...stored, planId: plan.id });
  if (!ready) throw Error('missing stored comparison');
  const legacy =
    '이 기간에 실제로 기록된 월~금과 토~일을 비교했어요. 기록이 있는 날만 포함하고, 각 그룹에 최소 4일이 필요해요. 공휴일은 따로 구분하지 않아요. 차이의 원인이나 진단을 뜻하지 않아요.';
  const answer = '첫 문단\n\n원래 비교값';
  const old = answer + '\n\n' + legacy;
  expect(savedAnswerText({ answer: old, healthPattern: ready })).toBe(
    answer + '\n\n기록이 있는 월~금과 토~일을 비교했어요.',
  );
  const inText = '사용자 글에 인용: ' + legacy + '\n\n뒤 문단';
  expect(savedAnswerText({ answer: inText, healthPattern: ready })).toBe(
    inText,
  );
  expect(savedAnswerText({ answer: old })).toBe(old);
  expect(
    savedAnswerText({ answer: old, healthPattern: ready, partial: true }),
  ).toBe(old);
  const sleeping = healthPatternPlanFor(
    'bedtime-clock',
    'bedtime-clock',
    'same_civil_day',
    'weekday_vs_weekend_observed',
  );
  if (!sleeping) throw Error('missing sleep plan');
  expect(
    savedAnswerText({
      answer: old,
      healthPattern: { ...ready, planId: sleeping.id },
    }),
  ).toBe(old);
});
