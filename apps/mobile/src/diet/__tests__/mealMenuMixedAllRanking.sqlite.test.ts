import { emptyMealNutrients, type CustomFood } from '@orot/domain';
import {
  createCustomFood,
  listCustomFoods,
  updateCustomFood,
} from '@orot/storage';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../../nutritionReference/nutritionReferenceQuery';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';
const title = '검증탄산콜라';
const now = '2026-12-12T03:00:00.000Z';
const tracked = {
  ...manualMenuItem('보존 수동 항목'),
  portion: 0.6,
  enteredQuantity: { value: 60, unit: 'ml' as const },
};
function reference(
  code: string,
  name: string,
  maker: number | null,
  kcal: number,
  fiber: number | null,
) {
  return [
    code,
    name,
    maker,
    kcal,
    2,
    '125mL',
    '30mL',
    undefined,
    undefined,
    fiber,
    16,
  ] as const;
}
test.each(['registration', 'manual'] as const)(
  '%s links the current exact personal row from the full mixed All page',
  async trigger => {
    const f = await printedMeal(trigger, {
      reply: title,
      menu: [tracked],
      extraProducts: [reference('outside-mixed-page', title, 3, 7500, null)],
    });
    try {
      for (let idx = 0; idx < NUTRITION_REFERENCE_RESULT_LIMIT; idx++) {
        await createCustomFood(
          f.database,
          personal(
            'only-local-' + idx,
            idx === 0 ? title : title + ' 내 레시피 ' + idx,
            100,
            0,
            null,
          ),
        );
      }
      const all = await searchMealFoods(
        {
          listCustomFoods: () => listCustomFoods(f.database),
          openReference: f.openReference,
        },
        title,
        'all',
      );
      expect(all).toHaveLength(NUTRITION_REFERENCE_RESULT_LIMIT);
      expect(all.every(row => row.kind === 'custom')).toBe(true);
      expect(f.openReference).not.toHaveBeenCalled();
      await f.run();
      const items = (await f.saved())!.meal.menuItems;
      expect(items[0]).toMatchObject(tracked);
      expect(items[1]).toMatchObject({
        name: title,
        nutritionSource: 'user_custom',
        foodRef: { kind: 'custom_food', id: 'only-local-0' },
        portion: 1,
        servingAmount: 100,
        servingUnit: 'ml',
        nutrientsPerServing: { energyKcal: 0, fiberG: null },
      });
      expect(items[1]?.enteredQuantity).toBeUndefined();
    } finally {
      f.close();
    }
  },
);
function personal(
  id: string,
  name: string,
  servingAmount: number,
  energyKcal: number,
  fiberG: number | null,
  lastUsedAt = now,
): CustomFood {
  return {
    id,
    name,
    servingLabel: servingAmount + ' mL',
    servingAmount,
    servingUnit: 'ml',
    source: 'user_custom',
    estimatedBy: null,
    createdAt: now,
    updatedAt: now,
    lastUsedAt,
    nutrients: { ...emptyMealNutrients(), energyKcal, fiberG },
  };
}
test.each(['registration', 'manual'] as const)(
  '%s ranks real mixed sources and keeps current transaction authority',
  async trigger => {
    const f = await printedMeal(trigger, {
      reply: title + '\n검증석류음료',
      menu: [tracked],
      extraProducts: [
        reference('available-public', title, 3, 7500, null),
        reference('stronger-public', '검증석류음료', null, 10000, 0),
      ],
    });
    try {
      // Same private identity, different actual recorded servings and nutrients.
      // In a genuine tie the current All order, not insertion, chooses one.
      const earlier = personal(
        'older-private',
        title,
        200,
        80,
        null,
        '2026-12-11T03:00:00.000Z',
      );
      const winner = personal('winning-private', title, 90, 5, 0);
      await createCustomFood(f.database, winner);
      await createCustomFood(f.database, earlier);
      await createCustomFood(
        f.database,
        personal('weaker-private', '검증석류음료 내 레시피', 100, 12, null),
      );
      const all = await searchMealFoods(
        {
          listCustomFoods: () => listCustomFoods(f.database),
          openReference: f.openReference,
        },
        title,
        'all',
      );
      expect(
        all.map(row => (row.kind === 'custom' ? row.food.id : row.food.code)),
      ).toEqual(['winning-private', 'older-private', 'available-public']);
      await f.run();
      const items = (await f.saved())!.meal.menuItems;
      expect(items[1]).toMatchObject({
        name: title,
        foodRef: { kind: 'custom_food', id: 'winning-private' },
        servingAmount: 90,
        servingUnit: 'ml',
        portion: 1,
        nutrientsPerServing: { energyKcal: 5, fiberG: 0 },
      });
      expect(items[2]).toMatchObject({
        name: '검증석류음료',
        foodRef: { kind: 'official_db', code: 'stronger-public' },
        servingAmount: 30,
        servingUnit: 'ml',
        portion: 1,
        nutrientsPerServing: { energyKcal: 30, fiberG: 0 },
      });
      expect(items.slice(1).map(item => item.enteredQuantity)).toEqual([
        undefined,
        undefined,
      ]);
    } finally {
      f.close();
    }
  },
);
test.each(['private changed', 'authority retired'] as const)(
  'late %s may not save a stale matched reference',
  async mode => {
    const f = await printedMeal('manual', {
      reply: title + '\n검증석류음료\n미색종이산책',
      menu: [tracked],
      extraProducts: [
        reference('the-elsewhere-current', '검증석류음료', null, 10000, 0),
      ],
    });
    try {
      const before = personal('private-before', title, 90, 5, 0);
      await createCustomFood(f.database, before);
      const open = f.openReference.getMockImplementation()!;
      f.openReference.mockImplementationOnce(async () => {
        if (mode === 'authority retired') f.retire();
        else
          await updateCustomFood(f.database, {
            ...before,
            updatedAt: '2026-12-13T03:00:00.000Z',
            nutrients: { ...before.nutrients, energyKcal: 90 },
          });
        return open();
      });
      await f.run();
      const items = (await f.saved())!.meal.menuItems;
      expect(items[0]).toEqual(tracked);
      if (mode === 'authority retired') expect(items).toEqual([tracked]);
      else {
        expect(items[1]).toMatchObject({ name: title, foodRef: null });
        expect(items[2]).toMatchObject({
          foodRef: { kind: 'official_db', code: 'the-elsewhere-current' },
        });
        expect(items[3]).toMatchObject({ name: '미색종이산책', foodRef: null });
      }
    } finally {
      f.close();
    }
  },
);
test('an existing AI-labelled name can receive an exact personal source without changing entered consumption', async () => {
  const entered = {
    ...manualMenuItem(title),
    nameSource: 'ai' as const,
    portion: 0.65,
    enteredQuantity: { value: 65, unit: 'ml' as const },
  };
  const f = await printedMeal('manual', {
    reply: title,
    menu: [tracked, entered],
  });
  try {
    await createCustomFood(
      f.database,
      personal('exact-personal', title, 90, 5, 0),
    );
    await f.run();
    const items = (await f.saved())!.meal.menuItems;
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual(tracked);
    expect(items[1]).toMatchObject({
      name: title,
      foodRef: { kind: 'custom_food', id: 'exact-personal' },
      servingAmount: 90,
      portion: 0.72,
      enteredQuantity: { value: 65, unit: 'ml' },
      nutrientsPerServing: { energyKcal: 5, fiberG: 0 },
    });
  } finally {
    f.close();
  }
});
