import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import {
  HEALTH_PATTERN_CATALOG,
  type HealthPatternPlan,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { matchHealthPatternPairs } from '../../../healthEvidence/healthContext/healthPatternPairing';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { openSelectedPatternDatabase } from './selectedPatternDatabase';
import { seedPatternMeal, seedPatternNight } from './selectedPatternMeals';

export const seoul = (day: number, time: string) =>
  new Date(
    `2035-01-${String(day).padStart(2, '0')}T${time}:00+09:00`,
  ).toISOString();
const window = {
  fromInclusive: seoul(1, '00:00'),
  toExclusive: seoul(20, '00:00'),
  timeZone: 'Asia/Seoul',
};
export const mealTestSignal = new AbortController().signal;
const always = {
  isCurrent: () => true,
  protectedDataAvailable: async () => true,
};
export const mealPlans = HEALTH_PATTERN_CATALOG.filter(plan =>
  plan.exposure.endsWith('-recorded-meal-clock'),
);
export const planFor = (
  exposure: HealthPatternPlan['exposure'],
  outcome: HealthPatternPlan['outcome'],
) => mealPlans.find(p => p.exposure === exposure && p.outcome === outcome)!;
export const lastMeal = planFor('last-recorded-meal-clock', 'asleep-duration');
export const firstMeal = planFor(
  'first-recorded-meal-clock',
  'asleep-duration',
);

/** Four evenings with an early last meal and long sleep, then four with a late
 * last meal and short sleep. The last of them ate and slept after midnight. */
export async function openMealNights(stages?: readonly string[]) {
  const f = await openSelectedPatternDatabase();
  const { database } = f.sqlite;
  const meal = (id: string, day: number, time: string) =>
    seedPatternMeal(database, id, seoul(day, time), 540);
  const night = (day: number, from: string, to: string, fromDay = day) =>
    seedPatternNight(
      f.repository,
      `night-${day}`,
      seoul(fromDay, from),
      seoul(day + 1, to),
      stages,
    );
  for (let day = 2; day <= 5; day++) {
    await meal(`first-${day}`, day, `07:0${day}`);
    await meal(`last-${day}`, day, `18:0${day}`);
    await night(day, '22:00', '06:00');
  }
  for (let day = 6; day <= 8; day++) {
    await meal(`first-${day}`, day, `09:0${day}`);
    await meal(`last-${day}`, day, `21:0${day}`);
    await night(day, '23:30', '05:00');
  }
  await meal('first-9', 9, '09:09');
  await meal('last-9', 10, '00:30');
  await night(9, '01:00', '06:00', 10);
  const read = createSelectedPatternQuantityReader(database, always);
  return {
    ...f,
    database,
    meal,
    night,
    summarize: () =>
      readCommittedHealthPatternRecommendations(
        createHealthContextReader(database),
        {
          window,
          signal: mealTestSignal,
          current: () => true,
          protectedDataAvailable: async () => true,
          canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
        },
      ),
    async pairs(plan: HealthPatternPlan) {
      const result = await read(
        plan,
        { window },
        {
          signal: mealTestSignal,
          ...always,
        },
      );
      if (result.status !== 'ready') throw Error(result.status);
      const matched = matchHealthPatternPairs(
        plan,
        result.exposure,
        result.outcome,
      );
      if (matched.status !== 'paired') throw Error('Missing pairs');
      const byDate = Object.fromEntries(
        matched.pairs.map(pair => [pair.exposureDate.slice(-2), pair.exposure]),
      );
      const cited = matched.pairs.map(
        pair =>
          result.registry.resolve(pair.exposureReferences[0]!)!.evidenceId,
      );
      return { result, pairs: matched.pairs, byDate, cited };
    },
  };
}
