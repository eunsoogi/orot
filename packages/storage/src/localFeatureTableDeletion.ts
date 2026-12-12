import { clearCalendarClassificationCache } from './calendarClassificationCache';
import { clearMealMenuAutoAnalysis } from './mealMenuAutoAnalysisTable';
import { clearMealTables } from './mealMigrations';
import type { SqlExecutor } from './sql';

/** Feature tables outside the record kinds that the all-local-data wipe must
 * also empty inside its single deletion transaction. */
export async function clearLocalFeatureTables(transaction: SqlExecutor): Promise<void> {
  await clearCalendarClassificationCache(transaction);
  await clearMealTables(transaction);
  await clearMealMenuAutoAnalysis(transaction);
}
