import type { DailyReportOutput, MealNutritionTotals } from '@orot/domain';
import { dietNutrientPresentation } from '../../diet/dietNutrientPresentation';
import { t } from '../../i18n';
import { fingerprint } from './evidenceUtils';

type Claim = DailyReportOutput['supportedContext'][number];
type Meal = {
  readonly id: string;
  readonly slot?: string;
  readonly localNutrition?: MealNutritionTotals;
};

export const dailyMealNutritionRevisionPrefix = 'meal-nutrition-v1:';
const datedMealNutritionRevisionPrefix = 'meal-nutrition-v2:';
export const isDailyMealNutritionRevision = (revision: string) =>
  revision.startsWith(dailyMealNutritionRevisionPrefix) ||
  revision.startsWith(datedMealNutritionRevisionPrefix);
export const dailyMealNutritionRevisionHasDates = (revision: string) =>
  revision.startsWith(datedMealNutritionRevisionPrefix);

/** Preserve old meal citations; new numerical claims also bind the measured
 * portion totals. None of this revision material enters the model. */
export function dailyMealRevision(
  fact: object,
  occurredAt: string,
  nutrition?: MealNutritionTotals,
  localDates?: { readonly ingestedAt: string; readonly updatedAt: string },
) {
  const legacy = { ...fact, occurredAt };
  if (!nutrition) return fingerprint(legacy);
  if (!localDates)
    return (
      dailyMealNutritionRevisionPrefix + fingerprint({ ...legacy, nutrition })
    );
  return (
    datedMealNutritionRevisionPrefix +
    fingerprint({ ...legacy, nutrition, localDates })
  );
}

const metrics = ['sodiumMg', 'proteinG', 'energyKcal'] as const;

/** The single statement describes the logged meals, not a whole day's
 * intake or conformity to a diet target. A missing number is never zero. */
export function dailyReportMealNutrition(
  meals: readonly Meal[],
): Claim | undefined {
  if (!meals.length) return;
  const findings = metrics.flatMap(key => {
    const portions = meals.map(meal => meal.localNutrition?.[key]);
    if (
      portions.some(
        portion =>
          !portion ||
          portion.value === null ||
          portion.counted !== portion.foods ||
          portion.includesAiEstimate,
      )
    )
      return [];
    const total = portions.reduce((sum, portion) => sum + portion!.value!, 0);
    return [{ key, total, portions }];
  });
  // Calories lead only when every admitted meal has a measured value, including a true zero.
  const energy = findings.find(item => item.key === 'energyKcal');
  const ranked = [
    ...findings.filter(item => item.total > 0),
    ...findings.filter(item => !item.total),
  ];
  const selected = energy
    ? [energy, ...ranked.filter(item => item.key !== 'energyKcal').slice(0, 1)]
    : ranked.slice(0, 2);
  const first = selected[0];
  if (!first) return;
  const amount = (key: (typeof metrics)[number], value: number) => {
    const { amount: formatted, unit } = dietNutrientPresentation(key, {
      value,
      counted: 0,
      foods: 0,
      includesAiEstimate: false,
    });
    return `${formatted} ${unit}`;
  };
  const listed = selected
    .map(
      ({ key, total }) => `${t(`diet.nutrition.${key}`)} ${amount(key, total)}`,
    )
    .join(', ');
  const major =
    meals.length > 1
      ? first.portions.findIndex(portion => portion!.value! > first.total / 2)
      : -1;
  const slot = meals[major]?.slot;
  return {
    text: [
      t('dailyReport.meal.loggedNutrition', { listed }),
      ...(slot
        ? [
            t('dailyReport.meal.majorContribution', {
              nutrient: t(`diet.nutrition.${first.key}`),
              amount: amount(first.key, first.portions[major]!.value!),
              slot,
            }),
          ]
        : []),
    ].join(' '),
    sourceReferences: meals.map(({ id }) => ({ source: 'meal', recordId: id })),
  };
}

/** The local nutrient finding is presentation only, not permission to pass
 * nutrition into a later model or saved-result tool. */
export const dailyMealNutritionDisplayOnly = (claim: Claim) =>
  (claim.focus === 'takeaway' || claim.focus === 'observation') &&
  claim.sourceReferences.length > 0 &&
  claim.sourceReferences.every(ref => ref.source === 'meal');

/** The statements of a saved report that a later model request may read, in
 * report order. They are passed on under the existing saved-artifact scope,
 * which never acquired a grant for nutrition. */
export const dailyReportModelStatements = (
  report: Pick<
    DailyReportOutput,
    'observations' | 'supportedContext' | 'followUpQuestions'
  >,
): readonly string[] => [
  ...report.observations
    .filter(
      claim =>
        claim.section !== 'history' ||
        claim.sourceReferences.some(ref => ref.source !== 'meal'),
    )
    .map(claim => claim.text),
  ...report.supportedContext
    .filter(claim => !dailyMealNutritionDisplayOnly(claim))
    .map(claim => claim.text),
  ...report.followUpQuestions,
];
