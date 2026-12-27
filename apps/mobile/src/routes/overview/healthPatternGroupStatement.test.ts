import { healthPatternPlanFor } from '../../healthEvidence/healthContext/healthPatternCatalog';
import { decodeSavedHealthPattern } from '../../storage/savedHealthPattern';
import { healthPatternAnswerParagraphs } from './healthPatternAnswerParagraphs';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import {
  presentOwnedHealthPattern,
  presentSavedHealthPattern,
} from './healthPatternResultPresentation';
import { savedAnswerText } from './healthPatternWeekpartRule';

const timing = 'earlier_vs_later_observed';
const amount = 'lower_vs_upper_observed';
const pressure = 'systolic-pressure';
const bedtime = 'bedtime-clock';

/** Two groups 20 units apart, with the upper group above or below the lower. */
function comparison(
  [exposure, outcome, alignment, group]: Readonly<
    Parameters<typeof healthPatternPlanFor>
  >,
  direction: 1 | -1,
) {
  const plan = healthPatternPlanFor(exposure, outcome, alignment, group);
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
    outcomeDifference: 20 * direction,
    worthwhileDifference: 5,
    exposureSplit: 480,
    lower: { mean: 660, count: 4 },
    upper: { mean: 660 + 20 * direction, count: 4 },
  });
  if (!saved) throw Error('Missing saved comparison');
  const live = presentOwnedHealthPattern(
    { plan, question: healthPatternQuestion(plan) },
    4,
    { status: saved.status, comparison: saved, references: [] },
  );
  const reopened = presentSavedHealthPattern(saved);
  if (!live || !reopened) throw Error('Missing presented comparison');
  return { saved, live, reopened };
}

test.each([
  [
    ['workout-start-clock', pressure, 'same_civil_day', timing],
    1,
    '늦은 그룹의 평균이 이른 그룹보다 20 mmHg 높았어요.',
    '두 번째 그룹의 평균이 20 mmHg 더 높았어요.',
    '이른 그룹 660 mmHg, 늦은 그룹 680 mmHg',
  ],
  [
    ['workout-start-clock', pressure, 'same_civil_day', timing],
    -1,
    '늦은 그룹의 평균이 이른 그룹보다 20 mmHg 낮았어요.',
    '두 번째 그룹의 평균이 20 mmHg 더 낮았어요.',
    '이른 그룹 660 mmHg, 늦은 그룹 640 mmHg',
  ],
  [
    ['last-recorded-meal-clock', bedtime, 'same_night', timing],
    1,
    '늦은 그룹의 평균 시각이 이른 그룹보다 20분 늦었어요.',
    '두 번째 그룹의 평균 시각이 20분 더 늦었어요.',
    '이른 그룹 23:00, 늦은 그룹 23:20',
  ],
  [
    ['last-recorded-meal-clock', bedtime, 'same_night', timing],
    -1,
    '늦은 그룹의 평균 시각이 이른 그룹보다 20분 빨랐어요.',
    '두 번째 그룹의 평균 시각이 20분 더 빨랐어요.',
    '이른 그룹 23:00, 늦은 그룹 22:40',
  ],
  [
    ['body-mass', pressure, 'same_civil_day', amount],
    1,
    '높은 그룹의 평균이 낮은 그룹보다 20 mmHg 높았어요.',
    '두 번째 그룹의 평균이 20 mmHg 더 높았어요.',
    '낮은 그룹 660 mmHg, 높은 그룹 680 mmHg',
  ],
  [
    ['body-mass', pressure, 'same_civil_day', amount],
    -1,
    '높은 그룹의 평균이 낮은 그룹보다 20 mmHg 낮았어요.',
    '두 번째 그룹의 평균이 20 mmHg 더 낮았어요.',
    '낮은 그룹 660 mmHg, 높은 그룹 640 mmHg',
  ],
  [
    ['steps', bedtime, 'same_night', amount],
    1,
    '높은 그룹의 평균 시각이 낮은 그룹보다 20분 늦었어요.',
    '두 번째 그룹의 평균 시각이 20분 더 늦었어요.',
    '낮은 그룹 23:00, 높은 그룹 23:20',
  ],
  [
    ['steps', bedtime, 'same_night', amount],
    -1,
    '높은 그룹의 평균 시각이 낮은 그룹보다 20분 빨랐어요.',
    '두 번째 그룹의 평균 시각이 20분 더 빨랐어요.',
    '낮은 그룹 23:00, 높은 그룹 22:40',
  ],
] as const)(
  'a %j result with direction %i names its groups like the line below it',
  (plan, direction, statement, before, groups) => {
    const { saved, live, reopened } = comparison(plan, direction);
    for (const shown of [live, reopened]) {
      expect(shown.statement).toBe(statement);
      expect(shown.comparison).toBe(groups);
    }

    // An answer saved with the earlier words is shown and copied like its card,
    // and the stored text itself is left as it was.
    const current = [
      live.question,
      ...healthPatternAnswerParagraphs(live),
    ].join('\n\n');
    const row = Object.freeze({
      answer: current.replace(statement, before),
      healthPattern: saved,
    });
    expect(row.answer).toContain(before);
    expect(savedAnswerText(row)).toBe(current);
    expect(row.answer).toContain(before);
    expect(savedAnswerText({ ...row, answer: current })).toBe(current);
    // The same words elsewhere are not the app's first sentence.
    for (const untouched of [
      { answer: row.answer },
      { ...row, partial: true as const },
      { ...row, answer: row.answer + '\n\n뒤 문단' },
      { ...row, answer: before + '\n\n' + current },
    ])
      expect(savedAnswerText(untouched)).toBe(untouched.answer);
  },
);
