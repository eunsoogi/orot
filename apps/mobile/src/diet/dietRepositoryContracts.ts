import type { MealEntry } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import type { LostPhotoRestore } from './lostMealPhotos';
import type { MealPhotoFiles } from './mealPhotoNative';
import type { MealDraft, PreparedMealPhoto } from './mealRegistration';
import type { DeleteSelectedMeals } from './dietSelectedMealDeletion';

export interface DietDay {
  readonly meals: readonly StoredMeal[];
  readonly hasAnyMeal: boolean;
  /** Local days in the requested range that have at least one meal. */
  readonly datesWithMeals: readonly string[];
}

export type SaveDraftsResult =
  | { readonly status: 'saved'; readonly mealIds: readonly string[] }
  | {
      readonly status: 'already_registered';
      readonly mealId: string;
      readonly savedMealIds: readonly string[];
    };

export type AcceptedMealPhotos = (ids: readonly string[]) => void;

export interface DietRepository {
  loadDay(
    localDate: string,
    range: { readonly from: string; readonly to: string },
  ): Promise<DietDay>;
  readMeal(mealId: string): Promise<StoredMeal | null>;
  /**
   * Drops photos already owned by a meal and discards their new files. A photo whose
   * registered copy lost its files goes back into that meal instead and counts as registered.
   */
  withoutRegistered(
    photos: readonly PreparedMealPhoto[],
    accepted?: AcceptedMealPhotos,
  ): Promise<{ photos: PreparedMealPhoto[]; registered: number }>;
  /**
   * Stores each draft as a meal, in order. A duplicate photo stops the save and discards the
   * remaining files; any other failure throws with `savedMealIds` and keeps the remaining files.
   */
  saveDrafts(
    drafts: readonly MealDraft[],
    newId: () => string,
    now: string,
    accepted?: AcceptedMealPhotos,
  ): Promise<SaveDraftsResult>;
  updateMeal(meal: MealEntry): Promise<void>;
  /** Resolves relinked lost photos, maybe of other meals (#3280). Retry keeps files (#3288). */
  addPhotos(
    mealId: string,
    photos: readonly PreparedMealPhoto[],
    accepted?: AcceptedMealPhotos,
  ): Promise<LostPhotoRestore['restored']>;
  removePhoto(mealId: string, photoId: string): Promise<void>;
  deleteMeal(mealId: string, now: string): Promise<void>;
  deleteSelectedMeals: DeleteSelectedMeals;
  /** Launch cleanup: completes legacy marked deletions and removes orphan files. */
  recover(now: string, verify?: () => void): Promise<void>;
  discardPhotos(ids: readonly string[], deferred?: boolean): Promise<void>;
  /** Display and thumbnail file URLs; photos whose files are missing are left out. */
  photoFiles(ids: readonly string[]): Promise<Record<string, MealPhotoFiles>>;
}
