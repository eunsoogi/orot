import { useContext, useSyncExternalStore } from 'react';
import {
  dayNutritionTotals,
  deviceLocalDateKey,
  type MealNutritionTotals,
} from '@orot/domain';
import { readMealDay, type SqlExecutor } from '@orot/storage';
import {
  eligibilityDay,
  readDailyRecordPresence,
  type DailyRecordPresence,
} from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { deviceTimeZone } from '../../i18n/civilTime';
import { hasNoStoredHistory } from './overviewAllHistoryPresence';
import { StartupOverviewContext } from './startupOverviewHandoff';

/** What the parts beside the charts draw from storage. Each part still does
 * its own read, but the splash waits for none of them: without this the part
 * is drawn empty first and changes in front of the person. */
export type StoredFirstDisplay = Readonly<{
  date: string;
  meals?: MealNutritionTotals | null | undefined;
  dailyKey?: string | undefined;
  records?: DailyRecordPresence | undefined;
  noHistory?: boolean | undefined;
}>;

/** Read in the snapshot of the charts. A failed part is only left out: its own
 * read decides then, and the charts must not fail with it. */
export async function readStoredFirstDisplay(
  tx: SqlExecutor,
  now: Date,
): Promise<StoredFirstDisplay> {
  const date = deviceLocalDateKey(now);
  const attempt = <T>(read: () => Promise<T>) => read().catch(() => undefined);
  const meals = await attempt(async () =>
    dayNutritionTotals(
      (await readMealDay(tx, date, date, date)).meals.map(({ meal }) => meal),
    ),
  );
  const day = eligibilityDay(now.toISOString(), deviceTimeZone());
  const records = await attempt(async () => {
    if (!day) return;
    const { rows } = await tx.execute(
      'SELECT 1 FROM daily_report_heads WHERE identity_key = ? AND deleted = 0',
      [day.identity.key],
    );
    // A saved summary of today draws itself; nothing asks for the records.
    if (rows.length) return;
    return readDailyRecordPresence(tx, day, new AbortController().signal);
  });
  const noHistory =
    records === 'none' ? await attempt(() => hasNoStoredHistory(tx)) : false;
  return {
    date,
    meals,
    dailyKey: day?.identity.key,
    records,
    noHistory,
  };
}

const never = () => () => {};
const nothing = () => undefined;

export function useStoredFirstDisplay() {
  const stored = useContext(StartupOverviewContext)?.stored;
  return useSyncExternalStore(
    stored?.subscribe ?? never,
    stored?.get ?? nothing,
  );
}
