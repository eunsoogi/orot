import { emptyMealNutrients } from '@orot/domain';
import {
  createCustomFood,
  deleteCustomFood,
  listCustomFoods,
} from '@orot/storage';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const baseFood = [
  ['brief-unbranded-tofu', '두부', null, 7000, 2],
  ['brief-fresh-eggplant', '가지', null, 2300, 1],
  ['brief-prepared-chicken', '찜닭', null, 14000, 0],
] as const;

test.each(['manual', 'registration'] as const)(
  '%s links corrected short foods across official catalog categories',
  async trigger => {
    const run = await printedMeal(trigger, {
      reply: '두푸\n가주\n찐닭',
      extraProducts: baseFood,
    });
    try {
      for (const [position, [code]] of baseFood.entries()) {
        const manual = await searchMealFoods(
          { listCustomFoods: async () => [], openReference: run.openReference },
          ['두푸', '가주', '찐닭'][position]!,
          'all',
        );
        expect(manual[0]).toMatchObject({ kind: 'public', food: { code } });
      }
      await run.run();
      const actual = (await run.saved())!.meal.menuItems;
      expect(actual).toMatchObject(
        baseFood.map(([code, name]) => ({
          name,
          foodRef: { kind: 'official_db', code },
          nameSource: 'ai',
          nutrientsPerServing: { sodiumMg: null },
        })),
      );
      expect(actual.map(item => mealFoodPortionLabel(item))).toEqual([
        '1인분',
        '1인분',
        '1인분',
      ]);
      expect(run.photo.requests).toHaveLength(1);
    } finally {
      run.close();
    }
  },
);

test.each(['manual', 'registration'] as const)(
  '%s links the same top reference as All search even when a manufacturer is set',
  async trigger => {
    const makerFood = ['maker-tofu', '두부', 3, 35000] as const;
    const run = await printedMeal(trigger, {
      reply: '두푸\n가지',
      extraProducts: [makerFood, baseFood[1]],
    });
    try {
      const manual = await searchMealFoods(
        { listCustomFoods: async () => [], openReference: run.openReference },
        '두푸',
        'all',
      );
      expect(manual[0]).toMatchObject({
        kind: 'public',
        food: { code: makerFood[0] },
      });
      await run.run();
      const items = (await run.saved())!.meal.menuItems;
      expect(items).toMatchObject([
        {
          name: '두부',
          foodRef: { code: makerFood[0], kind: 'official_db' },
          nutritionSource: 'official_db',
          nutrientsPerServing: { energyKcal: 105 },
        },
        { name: '가지', foodRef: { code: baseFood[1][0] } },
      ]);
      expect(items.map(item => mealFoodPortionLabel(item))).toEqual([
        '1인분',
        '1인분',
      ]);
      expect(run.photo.requests).toHaveLength(1);
    } finally {
      run.close();
    }
  },
);

const personal = '합성 별식';
const old = '합성 편집 완료';
const closeName = '합성 콩 요리 간장식';
const now = '2099-01-01T00:00:00.000Z';

function myFood(
  id: string,
  name: string,
  value: number,
  amount = 50,
  lastUsedAt: string | null = null,
) {
  return {
    id,
    name,
    servingLabel: amount + ' g',
    servingAmount: amount,
    servingUnit: 'g' as const,
    nutrients: { ...emptyMealNutrients(), energyKcal: value },
    source: 'user_custom' as const,
    estimatedBy: null,
    createdAt: now,
    updatedAt: now,
    lastUsedAt,
  };
}

test.each(['manual', 'registration'] as const)(
  '%s snaps personal foods using All search matching and order without replacing recorded edits',
  async trigger => {
    const edited = {
      ...manualMenuItem(old),
      enteredQuantity: { value: 76, unit: 'ml' as const },
    };
    const run = await printedMeal(trigger, {
      reply: [personal, old, '합성 콩 요리'].join('\n'),
      menu: [edited],
    });
    try {
      await createCustomFood(run.database, myFood('personal', personal, 42));
      await createCustomFood(run.database, myFood('edited', old, 32));
      await createCustomFood(run.database, myFood('closename', closeName, 31));
      const picker = {
        listCustomFoods: () => listCustomFoods(run.database),
        openReference: run.openReference,
      };
      expect(
        (await searchMealFoods(picker, '합성 콩 요리', 'all'))[0],
      ).toMatchObject({ kind: 'custom', food: { id: 'closename' } });
      await run.run();
      const items = (await run.saved())!.meal.menuItems;
      expect(items[0]).toEqual(edited);
      expect(items.slice(1)).toMatchObject([
        {
          name: personal,
          foodRef: { kind: 'custom_food', id: 'personal' },
          nameSource: 'ai',
          nutritionSource: 'user_custom',
          portion: 1,
          nutrientsPerServing: { energyKcal: 42, sodiumMg: null },
        },
        {
          name: closeName,
          foodRef: { kind: 'custom_food', id: 'closename' },
          nameSource: 'ai',
          nutritionSource: 'user_custom',
          portion: 1,
          nutrientsPerServing: { energyKcal: 31, sodiumMg: null },
        },
      ]);
      expect(JSON.stringify(run.photo.requests)).not.toContain(personal);
      expect(JSON.stringify(run.photo.requests)).not.toContain('closename');
    } finally {
      run.close();
    }
  },
);

test('multiple personal definitions pick the most recently used row, and removed ones stay unlinked', async () => {
  const run = await printedMeal('registration', {
    reply: personal,
  });
  try {
    await createCustomFood(
      run.database,
      myFood('older', personal, 42, 50, '2099-01-01T00:00:00.000Z'),
    );
    await createCustomFood(
      run.database,
      myFood('newer', personal, 43, 90, '2099-02-01T00:00:00.000Z'),
    );
    await run.run();
    expect((await run.saved())!.meal.menuItems).toMatchObject([
      {
        name: personal,
        foodRef: { kind: 'custom_food', id: 'newer' },
        servingAmount: 90,
        nutrientsPerServing: { energyKcal: 43 },
      },
    ]);
  } finally {
    run.close();
  }

  const removed = await printedMeal('registration', {
    reply: personal,
    onBeforeSearch: async () => {
      await deleteCustomFood(removed.database, 'personal');
    },
  });
  try {
    await createCustomFood(removed.database, myFood('personal', personal, 42));
    await removed.run();
    expect((await removed.saved())!.meal.menuItems).toMatchObject([
      {
        name: personal,
        foodRef: null,
        nutrientsPerServing: { energyKcal: null },
      },
    ]);
  } finally {
    removed.close();
  }
});

test('a transient search failure leaves only the failed item unlinked while sibling items link', async () => {
  const tagged = '푸른샘 감자두부';
  const run = await printedMeal('registration', {
    reply: tagged + '\n가지',
    extraProducts: [['source-without-maker', tagged, null, 4500], baseFood[1]],
    failFirstReferenceSearch: true,
  });
  try {
    await run.run();
    expect((await run.saved())!.meal.menuItems).toMatchObject([
      { name: tagged, foodRef: null, nutritionSource: null },
      { name: '가지', foodRef: { code: 'brief-fresh-eggplant' } },
    ]);
  } finally {
    run.close();
  }
});
