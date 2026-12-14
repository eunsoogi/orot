import { open } from '@op-engineering/op-sqlite';
import { optionalNativeModule } from '../native/requireNativeModule';
import {
  createNutritionReferenceSearch,
  type NutritionReferenceSearch,
} from './nutritionReferenceSearch';

type NutritionReferenceLocation = { directory(): Promise<string> };

let opening: Promise<NutritionReferenceSearch> | undefined;

/** Opens the public resource in place without creating or copying a database. */
export function openBundledNutritionReference(): Promise<NutritionReferenceSearch> {
  opening ??= connect().catch(error => {
    opening = undefined;
    throw error;
  });
  return opening;
}

async function connect(): Promise<NutritionReferenceSearch> {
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
    return await createNutritionReferenceSearch(database);
  } catch (error) {
    database.close();
    throw error;
  }
}
