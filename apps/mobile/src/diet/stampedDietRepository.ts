import type { StoredMeal } from '@orot/storage';
import { providerDiagnostic } from '../providers/diagnostics';
import type { Outcome } from '../providers/diagnosticTypes';
import type { DietRepository } from './dietRepository';
import type { MealPhotoNative, MealPhotoStampResult } from './mealPhotoNative';
import { mealStampChanged, stampMealPhotos } from './mealPhotoStamps';

/** One-time news from the latest save: stamping was put off because the device was full. */
export interface MealStampNotices {
  /**
   * True once after such a save; reading it clears it, so the notice is shown only once. With
   * `mealId`, only when that save stored the meal, such as the detail a camera save opens.
   */
  takeStorageFull(mealId?: string): boolean;
}

export interface StampedDietRepository extends DietRepository {
  /**
   * Stamped copies for a meal's photos, drawn now when missing or stale (for example photos
   * saved before stamping existed, after a restore, or after the app language changed).
   */
  stampedPhotos(
    stored: StoredMeal,
  ): Promise<Record<string, MealPhotoStampResult>>;
  readonly stampNotices: MealStampNotices;
}

/** Screens get the repository through context; tests may inject one without stamping. */
export function hasMealPhotoStamps(
  repository: DietRepository,
): repository is StampedDietRepository {
  return (
    typeof (repository as Partial<StampedDietRepository>).stampedPhotos ===
    'function'
  );
}

/** How long a confirmed save waits for its stamped copies before it returns anyway. */
export const MEAL_STAMP_WAIT_MS = 2500;

/**
 * Adds stamped photo copies to the meal repository without changing how rows and files are
 * stored (SPEC 3.1.1). Rows, display copies and thumbnails are saved first, exactly as without
 * stamping; only then are the stamped copies drawn, with the time the saved meal has. Stamping
 * never fails a save, never discards a photo and never holds a save longer than `waitMs`: a
 * photo without a copy shows the clean photo with the on-screen capsule, and its copy is drawn
 * again when the detail opens or the meal is exported. A full device is reported once through
 * `stampNotices`; failure kinds go only to the opt-in diagnostics, without content. Deleting,
 * undoing and launch cleanup need nothing here: the native store moves or removes each photo's
 * stamped copy together with its display copy and thumbnail.
 */
export function withMealPhotoStamps(
  base: DietRepository,
  native: MealPhotoNative,
  waitMs: number = MEAL_STAMP_WAIT_MS,
): StampedDietRepository {
  /** The meals of the latest save when its stamping was put off for lack of space. */
  let storageFull: readonly string[] | null = null;
  let latest = 0;

  /** Stamps each saved meal's photos, or only `only`, and returns the failure kinds seen. */
  const stamp = async (
    mealIds: readonly string[],
    only?: ReadonlySet<string>,
  ) => {
    const kinds = new Set<Outcome>();
    for (const mealId of mealIds) {
      try {
        const stored = await base.readMeal(mealId);
        if (!stored) continue;
        const ids = stored.photos
          .map(photo => photo.id)
          .filter(id => !only || only.has(id));
        const results = await stampMealPhotos(native, stored.meal, ids);
        for (const id of ids) {
          const kind = failureKind(results[id]);
          if (kind) kinds.add(kind);
        }
      } catch {
        // The saved meal stays as it is; its copies are drawn again on the next view.
        kinds.add('other');
      }
    }
    return kinds;
  };

  /**
   * Best effort, after a confirmed save; only the latest save of new photos (`notify`) may
   * leave the notice. A changed meal time is redrawn the same way without a notice.
   */
  const afterSave = async (
    mealIds: readonly string[],
    work: () => Promise<Set<Outcome>>,
    notify = true,
  ) => {
    const call = notify ? ++latest : latest;
    if (notify) storageFull = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'timeout'>(resolve => {
      timer = setTimeout(() => resolve('timeout'), waitMs);
    });
    const running = work().then(report);
    const kinds = await Promise.race([running, late]).finally(() =>
      clearTimeout(timer),
    );
    if (kinds === 'timeout') {
      // The copies keep drawing in the background; the detail draws any that are missing.
      providerDiagnostic('storage', 'meal_photo_stamp', 'timeout');
      return;
    }
    if (notify && call === latest && kinds.has('storage_full'))
      storageFull = mealIds;
  };

  return {
    ...base,
    async saveDrafts(drafts, newId, now) {
      const result = await base.saveDrafts(drafts, newId, now);
      const mealIds =
        result.status === 'saved' ? result.mealIds : result.savedMealIds;
      await afterSave(mealIds, () => stamp(mealIds));
      return result;
    },
    async addPhotos(mealId, photos) {
      const added = await base.addPhotos(mealId, photos);
      await afterSave([mealId], () =>
        stamp([mealId], new Set(photos.map(photo => photo.id))),
      );
      return added;
    },
    async updateMeal(meal) {
      const before = await base.readMeal(meal.id);
      await base.updateMeal(meal);
      if (!before || !mealStampChanged(before.meal, meal)) return;
      await afterSave([meal.id], () => stamp([meal.id]), false);
    },
    stampedPhotos: stored =>
      stampMealPhotos(
        native,
        stored.meal,
        stored.photos.map(photo => photo.id),
      ),
    stampNotices: {
      takeStorageFull(mealId) {
        if (!storageFull || (mealId && !storageFull.includes(mealId)))
          return false;
        storageFull = null;
        return true;
      },
    },
  };
}

/** Logs each failure kind of one save once; never ids, times or file names. */
function report(kinds: Set<Outcome>) {
  for (const kind of kinds)
    providerDiagnostic('storage', 'meal_photo_stamp', kind);
  return kinds;
}

function failureKind(result: MealPhotoStampResult | undefined): Outcome | null {
  if (!result || result.status === 'missing') return 'absent';
  if (result.status === 'ready') return null;
  if (result.reason === 'storage_full') return 'storage_full';
  return result.reason === 'protection_unavailable' ? 'unavailable' : 'failed';
}
