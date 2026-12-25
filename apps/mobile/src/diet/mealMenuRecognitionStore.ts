import type {
  MealMenuItem,
  MealMenuRecognition,
  MealPhoto,
} from '@orot/domain';
import {
  clearInterruptedMealMenuRecognitions,
  MealNotFoundError,
  readMeal,
  setMealMenuRecognition,
  updateMeal,
  type SqlDatabase,
  type StoredMeal,
} from '@orot/storage';
import {
  exampleTarget,
  matchMealMenuExample,
  mealMenuExampleIsCurrent,
  readMealMenuExamples,
  type MealMenuExample,
} from './mealMenuExamples';
import { resolveRecognizedCatalogWithPersonal } from './mealMenuPersonalCatalog';
import { fillRecognizedMenu, type MealMenuAutoFill } from './mealMenuAutoFill';
import type { ResolveMealMenuCatalog } from './mealMenuCatalog';

type MealMenuPhotoScope = {
  readonly startedAt: string;
  readonly photos: readonly Pick<MealPhoto, 'id' | 'contentHash'>[];
};

type MealMenuRecognitionCompletion = MealMenuAutoFill | 'source_retired' | null;

/** Reasons a search can end with. `timeout` is only read: earlier versions stored it. */
export type MealMenuRecognitionFailure = Exclude<
  Extract<MealMenuRecognition, { status: 'failed' }>['reason'],
  'timeout'
>;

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
  /** On-device evidence only; unavailable similarity never blocks ordinary recognition. */
  example?(
    meal: StoredMeal,
    current: () => boolean,
    resolveCatalog: ResolveMealMenuCatalog,
  ): Promise<MealMenuExample | undefined>;
  /** Adds new names and any local catalog snapshots in the completion transaction. */
  complete(
    mealId: string,
    names: readonly string[],
    now: string,
    input?: {
      readonly catalog?: ReadonlyMap<string, MealMenuItem>;
      readonly current: () => boolean;
      readonly evidence?: MealMenuExample;
      readonly source?: MealMenuPhotoScope;
      readonly includePersonal?: boolean;
      /** More requests of this meal follow: save the names, keep it running. */
      readonly more?: boolean;
      readonly fallback?: {
        readonly names: readonly string[];
        readonly catalog?: ReadonlyMap<string, MealMenuItem>;
      };
    },
  ): Promise<MealMenuRecognitionCompletion>;
  recoverInterrupted(): Promise<void>;
}

const ignoreMissing = (error: unknown) => {
  if (!(error instanceof MealNotFoundError)) throw error;
};

export function createMealMenuRecognitionStore(
  openDatabase: () => Promise<SqlDatabase>,
): MealMenuRecognitionStore {
  const retired = new Error('Meal recognition was retired.');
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
    async example(meal, current, resolveCatalog) {
      const target = exampleTarget(meal);
      if (!target || !current()) return;
      const snapshot = await readMealMenuExamples(
        await openDatabase(),
        meal.meal.id,
        target.hash,
      );
      return matchMealMenuExample(meal, snapshot, current, resolveCatalog);
    },
    async complete(mealId, names, now, input) {
      const database = await openDatabase();
      let result: MealMenuRecognitionCompletion = null;
      await database
        .transaction(async tx => {
          // Read inside the write so edits saved during the lookup are kept as they are.
          const stored = await readMeal(tx, mealId);
          if (input?.current() === false) return;
          const source = input?.source;
          if (!stored) {
            if (source) result = 'source_retired';
            return;
          }
          if (source) {
            const active = stored.menuRecognition;
            if (
              active?.status !== 'running' ||
              active.startedAt !== source.startedAt
            ) {
              result = 'source_retired';
              return;
            }
            // Only the images actually used by this run must remain owned.
            // Reordering them or changing unrelated photo rows is harmless.
            if (
              source.photos.some(
                sent =>
                  !stored.photos.some(
                    photo =>
                      photo.id === sent.id &&
                      photo.contentHash === sent.contentHash,
                  ),
              )
            ) {
              await setMealMenuRecognition(tx, mealId, null);
              if (input?.current() === false) throw retired;
              result = 'source_retired';
              return;
            }
          }
          let recognized = { names, catalog: input?.catalog };
          if (
            input?.evidence &&
            !(await mealMenuExampleIsCurrent(tx, stored, input.evidence))
          ) {
            if (!input.fallback) return;
            recognized = {
              names: input.fallback.names,
              catalog: input.fallback.catalog,
            };
          }
          if (input?.current() === false) return;
          if (source && input?.includePersonal) {
            recognized = await resolveRecognizedCatalogWithPersonal(
              tx,
              recognized,
              input.evidence ? input.fallback : undefined,
              stored.meal.menuItems,
              input.current,
            );
          }
          if (input?.current() === false) return;
          const fill = fillRecognizedMenu(
            stored.meal,
            recognized.names,
            now,
            recognized.catalog,
          );
          if (fill.added.length) await updateMeal(tx, fill.meal);
          // The local read can outlast consent or the selected model. Roll back
          // both the menu and lookup status if that authority retires mid-write.
          if (input?.current() === false) throw retired;
          if (!input?.more)
            await setMealMenuRecognition(tx, mealId, {
              status: 'complete',
              finishedAt: now,
            });
          if (input?.current() === false) throw retired;
          result = fill;
        })
        .catch(error => {
          if (error !== retired) throw error;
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
