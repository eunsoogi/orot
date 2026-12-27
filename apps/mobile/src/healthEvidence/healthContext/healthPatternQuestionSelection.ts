import type {
  HealthPatternMetric,
  HealthPatternPlan,
} from './healthPatternCatalog';

const topics = {
  'asleep-duration': 'sleep',
  'deep-sleep-duration': 'sleep',
  'rem-sleep-duration': 'sleep',
  'bedtime-clock': 'sleep',
  'wake-clock': 'sleep',
  steps: 'steps',
  'workout-active-minutes': 'workout',
  'workout-elapsed-minutes': 'workout',
  'workout-sessions': 'workout',
  'workout-start-clock': 'workout',
  'workout-end-clock': 'workout',
  'first-recorded-meal-clock': 'meal',
  'last-recorded-meal-clock': 'meal',
  'resting-heart-rate': 'heart-rate',
  'walking-heart-rate': 'heart-rate',
  'workout-heart-rate': 'heart-rate',
  'body-mass': 'weight',
  'systolic-pressure': 'blood-pressure',
  'diastolic-pressure': 'blood-pressure',
} as const satisfies Record<HealthPatternMetric, string>;

/** Treat variants of the same measurements as one relationship, including
 * reversed plans, timing variants and systolic versus diastolic pressure. */
export function healthPatternQuestionCategory(plan: HealthPatternPlan): string {
  const a = topics[plan.exposure];
  const b = topics[plan.outcome];
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Two readings of one measurement, which never make a second question. */
const sameMeasurement: Partial<
  Record<HealthPatternMetric, HealthPatternMetric>
> = {
  'diastolic-pressure': 'systolic-pressure',
  'workout-elapsed-minutes': 'workout-active-minutes',
};

/** The measurements a question asks about, whatever their direction, day
 * alignment or grouping. */
function measuredPair({ exposure, outcome }: HealthPatternPlan): string {
  return [exposure, outcome]
    .map(metric => sameMeasurement[metric] ?? metric)
    .sort()
    .join(':');
}

export const minimumQuestionCategories = 3;
export const maximumQuestionCategories = 5;

/** Keep up to three local topic choices when adding suggestions. In each
 * chosen category, use its strongest eligible plan regardless of origin.
 * If a proposal wins a separate category, leave space to show it alongside
 * local suggestions. When fewer than three categories qualify, follow them with
 * eligible questions about other measurements, up to three in total. The input
 * holds only answerable plans, so a shorter list stays short. */
export function selectHealthPatternQuestions<T extends HealthPatternPlan>(
  local: readonly T[],
  ranked: readonly T[] = local,
  proposedPlanIds: ReadonlySet<string> = new Set(),
): readonly T[] {
  const selected = new Set<string>();
  for (const plan of local) {
    selected.add(healthPatternQuestionCategory(plan));
    if (selected.size === minimumQuestionCategories) break;
  }
  const strongest = new Map<string, T>();
  for (const plan of ranked) {
    const category = healthPatternQuestionCategory(plan);
    if (!strongest.has(category)) strongest.set(category, plan);
  }
  const proposed = [...strongest].find(
    ([category, plan]) =>
      !selected.has(category) && proposedPlanIds.has(plan.id),
  );
  if (proposed) selected.add(proposed[0]);
  for (const category of strongest.keys()) {
    if (selected.size === maximumQuestionCategories) break;
    selected.add(category);
  }
  const questions = [...strongest].flatMap(([category, plan]) =>
    selected.has(category) ? [plan] : [],
  );
  const measured = new Set(questions.map(measuredPair));
  for (const plan of ranked) {
    if (questions.length >= minimumQuestionCategories) break;
    if (measured.has(measuredPair(plan))) continue;
    measured.add(measuredPair(plan));
    questions.push(plan);
  }
  return questions;
}
