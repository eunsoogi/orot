import {
  emptyMealNutrients,
  MealMenuItemSchema,
  newMealFromPhotos,
  type CustomFood,
} from '@orot/domain';
import type { NutritionReferenceFood } from '../../nutritionReference/nutritionReferenceSearch';
import {
  directMealPortion,
  measuredMealPortion,
  recalculateSharedMeal,
  sharedMealPortion,
} from '../mealFoodPortion';
import { searchMealFoods } from '../mealFoodSearch';
import { editMealFoodSnapshot, mealFoodSnapshot } from '../mealFoodSnapshot';
import { manualFoodEntry, type ManualFoodFields } from '../mealFoodManualEntry';
import { preparedPhoto } from '../testSupport/dietTestSupport';

const now = '2026-12-12T03:00:00.000Z';

function customFood(name: string, id = 'food-1'): CustomFood {
  return {
    id,
    name,
    servingLabel: '100 g',
    servingAmount: 100,
    servingUnit: 'g',
    nutrients: { ...emptyMealNutrients(), energyKcal: 30 },
    source: 'user_custom',
    estimatedBy: null,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
  };
}

function publicFood(
  overrides: Partial<NutritionReferenceFood> = {},
): NutritionReferenceFood {
  return {
    code: 'sample',
    dataVersion: 'kr-food-2026-12-12',
    kind: 'processed',
    name: '김치',
    representativeName: null,
    category: null,
    manufacturer: null,
    sourceName: null,
    servingReference: '250g',
    foodWeight: '300g',
    nutrientBasis: '100g',
    nutrients: { ...emptyMealNutrients(), energyKcal: 50, fatG: 0 },
    createdOn: null,
    match: 'exact',
    ...overrides,
  };
}

test('personal results stay first in usage order and leave the remaining places to the public search', async () => {
  const older = customFood('김치', 'older');
  const newer = customFood('김치 찌개(식당)', 'newer');
  const official = publicFood();
  const search = jest.fn().mockResolvedValue([official]);
  const sources = {
    listCustomFoods: jest
      .fn()
      .mockResolvedValue([newer, older, customFood('두부')]),
    openReference: jest.fn().mockResolvedValue({ search }),
  };

  await expect(searchMealFoods(sources, '김 치', 'all')).resolves.toEqual([
    { kind: 'custom', food: newer },
    { kind: 'custom', food: older },
    { kind: 'public', food: official },
  ]);
  expect(search).toHaveBeenCalledWith('김 치', { limit: 28 });
});

test('empty, personal, and public-only searches do not open irrelevant databases', async () => {
  const search = jest.fn().mockResolvedValue([]);
  const sources = {
    listCustomFoods: jest.fn().mockResolvedValue([]),
    openReference: jest.fn().mockResolvedValue({ search }),
  };

  await expect(searchMealFoods(sources, '  ', 'all')).resolves.toEqual([]);
  expect(sources.listCustomFoods).not.toHaveBeenCalled();
  await expect(searchMealFoods(sources, '김치', 'custom')).resolves.toEqual([]);
  expect(sources.openReference).not.toHaveBeenCalled();
  sources.listCustomFoods.mockClear();
  await expect(searchMealFoods(sources, '김치', 'processed')).resolves.toEqual(
    [],
  );
  expect(sources.listCustomFoods).not.toHaveBeenCalled();
  expect(search).toHaveBeenCalledWith('김치', { kind: 'processed', limit: 30 });
});

test('snapshots use the public serving and preserve missing values and real zeros', () => {
  const item = mealFoodSnapshot({ kind: 'public', food: publicFood() });
  expect(MealMenuItemSchema.parse(item)).toMatchObject({
    nutritionSource: 'official_db',
    foodRef: {
      kind: 'official_db',
      code: 'sample',
      dataVersion: 'kr-food-2026-12-12',
    },
    servingAmount: 250,
    servingUnit: 'g',
    nutrientsPerServing: { energyKcal: 125, fatG: 0, proteinG: null },
  });
  const food = customFood('김치');
  const saved = mealFoodSnapshot({ kind: 'custom', food });
  food.nutrients.energyKcal = 99;
  expect(MealMenuItemSchema.parse(saved).nutrientsPerServing.energyKcal).toBe(
    30,
  );
});

test('incompatible serving units fall back to a compatible source weight or the original basis', () => {
  const processed = publicFood({ servingReference: '250 mL' });
  expect(mealFoodSnapshot({ kind: 'public', food: processed })).toMatchObject({
    servingAmount: 300,
    servingUnit: 'g',
    nutrientsPerServing: { energyKcal: 150 },
  });

  const raw = publicFood({ kind: 'raw', nutrientBasis: '100 mL' });
  expect(mealFoodSnapshot({ kind: 'public', food: raw })).toMatchObject({
    servingAmount: 100,
    servingUnit: 'ml',
    nutrientsPerServing: { energyKcal: 50 },
  });
});

test('explicit portions and measured or shared amounts obey the stored precision and limits', () => {
  expect(directMealPortion(0.25)).toEqual({
    portion: 0.25,
    sharePeople: null,
    shareTotal: null,
  });
  expect(directMealPortion(0.333)).toBeNull();
  expect(sharedMealPortion(1, 3)).toEqual({
    portion: 0.33,
    sharePeople: 3,
    shareTotal: 1,
  });
  expect(sharedMealPortion(1, 20)).toBeNull();
  expect(sharedMealPortion(1, 2.5)).toBeNull();
  const serving = { servingAmount: 500, servingUnit: 'g' } as const;
  expect(measuredMealPortion(serving, 250, 'g')?.portion).toBe(0.5);
  expect(measuredMealPortion(serving, 250, 'ml')).toBeNull();
});

test('manual input preserves blank nutrients and warns without rejecting inconsistent numbers', () => {
  const fields: ManualFoodFields = {
    name: '볶음',
    servingLabel: '1인분',
    servingAmount: '',
    servingUnit: 'g',
    nutrients: { energyKcal: '0', carbohydrateG: '1', sugarsG: '2' },
  };
  expect(manualFoodEntry(fields, 'food', now)).toMatchObject({
    inconsistent: true,
    food: {
      servingAmount: null,
      servingUnit: null,
      nutrients: { energyKcal: 0, proteinG: null },
    },
  });
  expect(
    manualFoodEntry(
      { ...fields, nutrients: { energyKcal: '5001' } },
      'food',
      now,
    ),
  ).toBeNull();
});

test('editing only the name keeps the nutrition source, but changing a nutrient makes it direct input', () => {
  const previous = {
    ...mealFoodSnapshot({ kind: 'public', food: publicFood() }),
    nameSource: 'ai' as const,
    portion: 0.5,
  };
  expect(
    editMealFoodSnapshot(previous, { ...previous, name: '배추김치' }),
  ).toMatchObject({
    nameSource: 'manual',
    nutritionSource: 'official_db',
    foodRef: previous.foodRef,
    portion: 0.5,
  });
  expect(
    editMealFoodSnapshot(previous, {
      ...previous,
      nutrientsPerServing: { ...previous.nutrientsPerServing, energyKcal: 120 },
    }),
  ).toMatchObject({
    nameSource: 'ai',
    nutritionSource: 'user_custom',
    foodRef: null,
    portion: 0.5,
  });
});

test('explicit recalculation changes only shared amounts and never leaves a partial update', () => {
  const food = mealFoodSnapshot({ kind: 'public', food: publicFood() });
  const meal = {
    ...newMealFromPhotos('meal', [preparedPhoto('a', now)], now),
    menuItems: [{ ...food, ...sharedMealPortion(1, 2)! }, food],
  };
  expect(
    recalculateSharedMeal(meal, 3)?.menuItems.map(item => [
      item.portion,
      item.sharePeople,
    ]),
  ).toEqual([
    [0.33, 3],
    [1, null],
  ]);
  expect(recalculateSharedMeal(meal, 20)).toBeNull();
  expect(meal.menuItems[0]?.portion).toBe(0.5);
});
