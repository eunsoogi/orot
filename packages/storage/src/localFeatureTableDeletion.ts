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

/** Optional checkpoint and summary tables cleared inside the all-local-data wipe. */
export async function clearOptionalCheckpointTables(transaction: SqlExecutor): Promise<void> {
  const checkpoints = await transaction.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?, ?)",
    ['langgraph_checkpoint_writes', 'langgraph_checkpoints', 'symptom_summary_runs'],
  );
  for (const row of checkpoints.rows) {
    if (
      row.name === 'langgraph_checkpoint_writes' ||
      row.name === 'langgraph_checkpoints' ||
      row.name === 'symptom_summary_runs'
    ) {
      await transaction.execute('DELETE FROM ' + row.name);
    }
  }
}
