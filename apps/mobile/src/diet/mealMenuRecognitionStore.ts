import type { MealMenuRecognition } from '@orot/domain';
import {
  clearInterruptedMealMenuRecognitions,
  MealNotFoundError,
  readMeal,
  setMealMenuRecognition,
  updateMeal,
  type SqlDatabase,
  type StoredMeal,
} from '@orot/storage';
import { fillRecognizedMenu, type MealMenuAutoFill } from './mealMenuAutoFill';

export type MealMenuRecognitionFailure = Extract<
  MealMenuRecognition,
  { status: 'failed' }
>['reason'];

/**
 * Writes of the AI menu lookup. It uses the existing `menu_recognition_json` column
 * beside the meal summary; no table is added. Every write is limited to a visible
 * meal: a meal deleted meanwhile is left alone. Skipping or cancelling leaves no
 * state (`null`), and launch cleanup clears a `running` state left by a stopped app.
 */
export interface MealMenuRecognitionStore {
  readMeal(mealId: string): Promise<StoredMeal | null>;
  begin(mealId: string, now: string): Promise<boolean>;
  /** Skip or cancel: back to "no state". Menus already added stay. */
  clear(mealId: string): Promise<void>;
  fail(
    mealId: string,
    reason: MealMenuRecognitionFailure,
    now: string,
  ): Promise<void>;
  /** Adds new names in the same transaction that marks the lookup complete. */
  complete(
    mealId: string,
    names: readonly string[],
    now: string,
  ): Promise<MealMenuAutoFill | null>;
  recoverInterrupted(): Promise<void>;
}

const ignoreMissing = (error: unknown) => {
  if (!(error instanceof MealNotFoundError)) throw error;
};

export function createMealMenuRecognitionStore(
  openDatabase: () => Promise<SqlDatabase>,
): MealMenuRecognitionStore {
  const setState = async (mealId: string, state: MealMenuRecognition | null) =>
    setMealMenuRecognition(await openDatabase(), mealId, state);
  return {
    async readMeal(mealId) {
      return readMeal(await openDatabase(), mealId);
    },
    async begin(mealId, now) {
      try {
        await setState(mealId, { status: 'running', startedAt: now });
        return true;
      } catch (error) {
        ignoreMissing(error);
        return false;
      }
    },
    async clear(mealId) {
      await setState(mealId, null).catch(ignoreMissing);
    },
    async fail(mealId, reason, now) {
      await setState(mealId, {
        status: 'failed',
        finishedAt: now,
        reason,
      }).catch(ignoreMissing);
    },
    async complete(mealId, names, now) {
      const database = await openDatabase();
      let result: MealMenuAutoFill | null = null;
      await database.transaction(async tx => {
        // Read inside the write so edits saved during the lookup are kept as they are.
        const stored = await readMeal(tx, mealId);
        if (!stored) return;
        const fill = fillRecognizedMenu(stored.meal, names, now);
        if (fill.added.length) await updateMeal(tx, fill.meal);
        await setMealMenuRecognition(tx, mealId, {
          status: 'complete',
          finishedAt: now,
        });
        result = fill;
      });
      return result;
    },
    async recoverInterrupted() {
      await clearInterruptedMealMenuRecognitions(await openDatabase());
    },
  };
}

let local: MealMenuRecognitionStore | undefined;
/** The lookup store bound to the app's encrypted database. */
export function localMealMenuRecognitionStore(): MealMenuRecognitionStore {
  local ??= createMealMenuRecognitionStore(async () =>
    (
      (await import('../storage/secureDatabase')) as typeof import('../storage/secureDatabase')
    ).openLocalAgentMemoryDatabase(),
  );
  return local;
}

let recovery: Promise<void> | undefined;
/**
 * Runs the launch cleanup once per app process. A failure is retried on the next
 * launch; it never blocks the diet screens, and nothing is sent again automatically.
 */
export function recoverMealMenuRecognitionOnce(
  store: () => MealMenuRecognitionStore = localMealMenuRecognitionStore,
): Promise<void> {
  recovery ??= Promise.resolve()
    .then(() => store().recoverInterrupted())
    .catch(() => undefined);
  return recovery;
}
