import type { CustomFood, MealMenuItem } from '@orot/domain';
import {
  listCustomFoods,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { visibleCustomMealFoods } from './mealFoodSearch';

export type MealFoodPersonalRanking = {
  readonly candidates: (
    nameKey: string,
    query: string,
  ) => readonly CustomFood[];
  readonly unavailableNames: (
    database: SqlDatabase,
    executor: SqlExecutor,
  ) => Promise<ReadonlySet<string>>;
};

/** Only the local store can create this receipt. Keep exact immutable candidate
 * payloads and page order in memory, never in the model input or a checkpoint. */
export function mealFoodPersonalRanking(
  owner: SqlDatabase,
  initial: readonly CustomFood[],
): MealFoodPersonalRanking {
  const reads = new Map<string, Map<string, string>>();
  return {
    candidates(nameKey, query) {
      const candidates = visibleCustomMealFoods(initial, query);
      const byQuery = reads.get(nameKey) ?? new Map<string, string>();
      byQuery.set(query, JSON.stringify(candidates));
      reads.set(nameKey, byQuery);
      return candidates;
    },
    async unavailableNames(database, executor) {
      if (!reads.size) return new Set();
      if (database !== owner) return new Set(reads.keys());
      try {
        const current = await listCustomFoods(executor);
        return new Set(
          [...reads].flatMap(([name, queries]) =>
            [...queries].some(
              ([query, version]) =>
                JSON.stringify(visibleCustomMealFoods(current, query)) !==
                version,
            )
              ? [name]
              : [],
          ),
        );
      } catch {
        // A failed private reproof must not authorize switching to a lower row.
        return new Set(reads.keys());
      }
    },
  };
}

/** Withdraw only links scoped to changed personal candidate pages. */
export async function reproveRankedMealLinks(
  database: SqlDatabase,
  executor: SqlExecutor,
  ranking: MealFoodPersonalRanking,
  catalog: ReadonlyMap<string, MealMenuItem> | undefined,
) {
  if (!catalog?.size) return catalog;
  const invalid = await ranking.unavailableNames(database, executor);
  if (!invalid.size) return catalog;
  const current = new Map(catalog);
  for (const key of invalid) {
    if (current.get(key)?.foodRef) current.delete(key);
  }
  return current;
}
