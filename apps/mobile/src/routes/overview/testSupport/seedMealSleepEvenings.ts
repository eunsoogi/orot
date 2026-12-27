import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  seedPatternMeal,
  seedPatternNight,
} from '../../../aiFeatures/integration/testSupport/selectedPatternMeals';
import type { ownedPatternScreenFixture } from './ownedPatternScreenFixture';

export const mealQuestion = /식사 기록 시각/u;

/** Eight past evenings, all within two weeks: later last meals come with
 * shorter sleep. */
export async function seedMealSleepEvenings(
  f: ReturnType<typeof ownedPatternScreenFixture>,
) {
  await prepareBorrowedDatabase(f.db.database);
  const local = (daysAgo: number, hour: number, minute = 0) => {
    const value = new Date();
    value.setDate(value.getDate() - daysAgo);
    value.setHours(hour, minute, 0, 0);
    return value;
  };
  for (let index = 0; index < 8; index++) {
    const day = index + 3;
    const late = index >= 4;
    const at = local(day, late ? 21 : 18, index);
    await seedPatternMeal(
      f.db.database,
      `meal-${index}`,
      at.toISOString(),
      -at.getTimezoneOffset(),
    );
    await seedPatternNight(
      f.repository,
      `night-${index}`,
      local(day, 23).toISOString(),
      local(day - 1, late ? 5 : 7).toISOString(),
    );
  }
}
