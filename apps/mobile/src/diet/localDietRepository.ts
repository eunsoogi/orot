import { openLocalAgentMemoryDatabase } from '../storage/secureDatabase';
import { createDietRepository, type DietRepository } from './dietRepository';
import { mealPhotoNative, type MealPhotoNative } from './mealPhotoNative';

let repository: DietRepository | null = null;

/** Lazily resolves the native module so a missing module surfaces as a screen error, not a crash. */
const lazyNative = new Proxy({} as MealPhotoNative, {
  get: (_target, name: keyof MealPhotoNative) => mealPhotoNative()[name],
});

/** The 식단 repository bound to the app's encrypted database and the protected photo store. */
export function openLocalDietRepository(): DietRepository {
  repository ??= createDietRepository(openLocalAgentMemoryDatabase, lazyNative);
  return repository;
}
