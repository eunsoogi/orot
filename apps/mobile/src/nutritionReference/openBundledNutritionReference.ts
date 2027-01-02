import { open } from '../storage/officialDatabaseClient';
import { optionalNativeModule } from '../native/requireNativeModule';
import { createNutritionReferenceSearch } from './nutritionReferenceSearch';
import {
  withManualNutritionSimilarity,
  type ManualNutritionReferenceSearch,
} from './manualNutritionReferenceSearch';

type NutritionReferenceLocation = { directory(): Promise<string> };

let opening: Promise<ManualNutritionReferenceSearch> | undefined;

/** Opens the public resource in place without creating or copying a database. */
export function openBundledNutritionReference(): Promise<ManualNutritionReferenceSearch> {
  opening ??= connect().catch(error => {
    opening = undefined;
    throw error;
  });
  return opening;
}

async function connect(): Promise<ManualNutritionReferenceSearch> {
  const location = optionalNativeModule<NutritionReferenceLocation>(
    'NutritionReferenceLocationModule',
  );
  if (!location)
    throw new Error('The nutrition reference location is unavailable.');

  const database = open({
    name: 'nutrition-reference.sqlite',
    location: await location.directory(),
    readOnly: true,
    failOnCreate: true,
  });
  try {
    const reference = await createNutritionReferenceSearch(database);
    return withManualNutritionSimilarity(database, reference);
  } catch (error) {
    await database.closeAsync();
    throw error;
  }
}
