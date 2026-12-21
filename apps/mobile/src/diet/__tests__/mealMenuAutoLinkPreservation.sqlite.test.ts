import { emptyMealNutrients, MEAL_LIMITS } from '@orot/domain';
import { createCustomFood, listCustomFoods, readMeal } from '@orot/storage';
import { manualMenuItem } from '../mealEdits';
import { fillRecognizedMenu } from '../mealMenuAutoFill';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { searchMealFoods } from '../mealFoodSearch';
import { mealFoodSnapshot } from '../mealFoodSnapshot';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import {
  fakePhotoInput,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { officialDish } from '../testSupport/officialDish';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

test('links null-nutrient personal food ahead of public rows and preserves manual edits and 12-item cap', async () => {
  const manual = {
    ...manualMenuItem('기존 수동 항목'),
    nutritionSource: 'user_custom' as const,
    portion: 2,
    enteredQuantity: { value: 2, unit: 'servings' as const },
    nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 250 },
  };
  const explicit = mealFoodSnapshot({
    kind: 'public',
    food: officialDish('동점 합성 간식', '30g', '30g', 99, {
      code: 'manual-picked',
    }),
  });
  const f = await printedMeal('manual', {
    reply: '합성 개인 무영양\n기존 수동 항목\n동점 합성 간식',
    extraProducts: [
      ['public-rival', '합성 개인 무영양', 3, 21000, 2, '30g', '30g'],
    ],
    menu: [manual, explicit],
  });
  try {
    await createCustomFood(f.database, {
      id: 'personal-null',
      name: '합성 개인 무영양',
      servingLabel: '1컵',
      servingAmount: null,
      servingUnit: null,
      nutrients: emptyMealNutrients(),
      source: 'user_custom',
      estimatedBy: null,
      createdAt: lookupNow,
      updatedAt: lookupNow,
      lastUsedAt: '2099-03-01T00:00:00.000Z',
    });
    const picker = await searchMealFoods(
      {
        listCustomFoods: () => listCustomFoods(f.database),
        openReference: f.openReference,
      },
      '합성 개인 무영양',
      'all',
    );
    expect(picker[0]).toMatchObject({
      kind: 'custom',
      food: { id: 'personal-null' },
    });
    await f.run();
    const items = (await f.saved())!.meal.menuItems;
    expect(items[0]).toEqual(manual);
    expect(items[1]).toEqual(explicit);
    expect(items[2]).toMatchObject({
      name: '합성 개인 무영양',
      foodRef: { kind: 'custom_food', id: 'personal-null' },
      nutritionSource: 'user_custom',
      nutrientsPerServing: { energyKcal: null },
    });
    expect(JSON.stringify(f.photo.requests)).not.toContain('합성 개인 무영양');

    const fullMeal = {
      ...(await f.saved())!.meal,
      menuItems: Array.from(
        { length: MEAL_LIMITS.menuItemsPerMeal - 1 },
        (_, i) => manualMenuItem('항목' + i),
      ),
    };
    const fill = fillRecognizedMenu(fullMeal, ['라면', '김치찌개'], lookupNow);
    expect(fill.added).toEqual(['라면']);
    expect(fill.overflow).toBe(1);
  } finally {
    f.close();
  }
});

test('enforces consent and model-fence retirement without persisting linked rows', async () => {
  const f = await lookupFixture();
  const run = mealRecognitionRunner(() => f);
  try {
    await f.addMeal('guarded');
    const photo = fakePhotoInput(() => text('라면'));
    const resolveCatalog = createMealMenuCatalogResolver(async () => ({
      search: async () => [officialDish('라면', '100g', '400g', 120)],
    }));
    await expect(
      run(photo, ['guarded'], { resolveCatalog }),
    ).resolves.toMatchObject({ status: 'not_consented', outcomes: [] });
    await f.consent.grant(recognitionTarget(photo.input));
    let active = true;
    const retired = createMealMenuCatalogResolver(async () => ({
      search: async () => {
        active = false;
        return [officialDish('라면', '100g', '400g', 120)];
      },
    }));
    await expect(
      run(photo, ['guarded'], {
        resolveCatalog: retired,
        isCurrent: () => active,
      }),
    ).resolves.toEqual({ status: 'skipped', outcomes: [] });
    expect((await readMeal(f.database, 'guarded'))!.meal.menuItems).toEqual([]);
  } finally {
    f.close();
  }
});
