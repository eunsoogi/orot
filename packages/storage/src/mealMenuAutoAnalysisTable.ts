import type { SqlExecutor } from './sql';

/**
 * Empties the "식사를 등록할 때 메뉴 자동 분석" setting for the all-local-data wipe. The
 * table lives in the encrypted database (so a device backup carries it with the rest)
 * and is created on first use by the app, so it may not exist yet. After the wipe the
 * setting is "not asked yet", matching the consent receipts removed with it.
 */
export async function clearMealMenuAutoAnalysis(transaction: SqlExecutor): Promise<void> {
  const present = await transaction.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meal_menu_auto_analysis'",
  );
  if (present.rows.length) await transaction.execute('DELETE FROM meal_menu_auto_analysis');
}
