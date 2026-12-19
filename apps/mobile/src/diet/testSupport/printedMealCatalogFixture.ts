import { localPackagedFoodReference } from './localPackagedFoodReference';
import { readMeal } from '@orot/storage';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import { agreeToMealMenuAutoAnalysis } from '../mealMenuAutoAnalysisSetting';
import type { MealPhotoPackageLabelGroup } from '../mealPhotoPackageEvidence';
import { packageLabelGroupsFixture } from './packageLabelGroupsFixture';
import { lookupFixture } from './mealMenuRecognitionTestSupport';

export async function printedMeal(
  trigger: 'registration' | 'manual',
  options: {
    readonly reply?: string;
    readonly labels?: () => Promise<readonly string[]>;
    readonly groups?: (
      ids: readonly string[],
    ) => Promise<readonly MealPhotoPackageLabelGroup[]>;
    readonly photos?: number;
    readonly failFirstReferenceOpen?: boolean;
    readonly failFirstReferenceSearch?: boolean;
    readonly extraProducts?: Parameters<typeof localPackagedFoodReference>[1];
    readonly menu?: ReturnType<typeof manualMenuItem>[];
  },
) {
  const meals = await lookupFixture();
  const reference = localPackagedFoodReference(
    undefined,
    options.extraProducts,
  );
  const close = () => {
    meals.close();
    reference.close();
  };
  try {
    const added = await meals.addMeal('printed-package', options);
    const photo = appleImageInputFixture({
      reply: async () => ({ text: options.reply ?? '요구르트' }),
    });
    let current = true;
    const example = jest.spyOn(meals.store, 'example');
    const packageLabelGroups = jest.fn(async (ids: readonly string[]) =>
      options.groups
        ? options.groups(ids)
        : packageLabelGroupsFixture(ids, [(await options.labels?.()) ?? []]),
    );
    let failSearch = options.failFirstReferenceSearch;
    const openReference = jest.fn(async () => {
      const database = await reference.open();
      return {
        ...database,
        async search(...args: Parameters<typeof database.search>) {
          if (failSearch) {
            failSearch = false;
            throw Error('synthetic transient catalog search');
          }
          return database.search(...args);
        },
      };
    });
    if (options.failFirstReferenceOpen)
      openReference.mockRejectedValueOnce(
        Error('synthetic transient catalog open'),
      );
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => photo.onDevice,
      setting: meals.setting,
      consent: meals.consent,
      store: meals.store,
      photos: { ...meals.photoSource, packageLabelGroups },
      resolveCatalog: createMealMenuCatalogResolver(openReference),
      fence: () => () => current,
      subscribeModel: () => () => undefined,
    });
    const input = await resolveFeaturePhotoInput(photo.onDevice);
    if (input.status !== 'supported') throw new Error(input.status);
    if (trigger === 'registration')
      await agreeToMealMenuAutoAnalysis({
        store: meals.setting,
        consent: meals.consent,
        target: recognitionTarget(input),
      });
    else await meals.consent.grant(recognitionTarget(input));
    const gate = await ports.check(trigger);
    if (gate.status !== 'ready') throw new Error(gate.status);
    return {
      close,
      added,
      addMeal: meals.addMeal,
      database: meals.database,
      photo,
      example,
      packageLabelGroups,
      openReference,
      retire: () => {
        current = false;
      },
      run: (signal = new AbortController().signal) =>
        ports.run({
          mealIds: ['printed-package'],
          photoInput: gate.input,
          signal,
        }),
      saved: async () => readMeal(meals.database, 'printed-package'),
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** Observe All's real official rows before or after a fixture completes. */
export function searchPrintedFixtureFoods(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
  query: string,
) {
  return searchMealFoods(
    { listCustomFoods: async () => [], openReference: fixture.openReference },
    query,
    'all',
  );
}
