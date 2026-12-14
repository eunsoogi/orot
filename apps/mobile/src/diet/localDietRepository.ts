import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../storage/secureDatabase';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { createDietRepository } from './dietRepository';
import { mealPhotoNative, type MealPhotoNative } from './mealPhotoNative';
import {
  withMealPhotoStamps,
  type StampedDietRepository,
} from './stampedDietRepository';

let repository: StampedDietRepository | null = null;

/** Lazily resolves the native module so a missing module surfaces as a screen error, not a crash. */
const lazyNative = new Proxy({} as MealPhotoNative, {
  get: (_target, name: keyof MealPhotoNative) => mealPhotoNative()[name],
});

/**
 * The 식단 repository bound to the app's encrypted database and the protected photo store,
 * with stamped photo copies made on save and on time changes.
 */
export function openLocalDietRepository(): StampedDietRepository {
  repository ??= withMealPhotoStamps(
    createDietRepository(openLocalAgentMemoryDatabase, lazyNative, {
      current: isCurrentLocalAgentMemoryDatabase,
      protection: createNativeProtectedDataWitness,
    }),
    lazyNative,
  );
  return repository;
}
