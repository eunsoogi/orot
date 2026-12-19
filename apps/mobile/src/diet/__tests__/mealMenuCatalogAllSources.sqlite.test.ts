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
  '%s links a close compatible reference without changing the recognized producer',
  async trigger => {
    const makerFood = ['maker-tofu', '두부', 3, 35000] as const;
    const run = await printedMeal(trigger, {
      reply: '두푸\n가지',
      extraProducts: [makerFood, baseFood[1]],
      groups: async () => [],
    });
    try {
      const manual = await searchMealFoods(
        { listCustomFoods: async () => [], openReference: run.openReference },
        '두푸',
        'all',
      );
      expect(manual).toContainEqual(
        expect.objectContaining({
          kind: 'public',
          food: expect.objectContaining({ code: makerFood[0] }),
        }),
      );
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

function myFood(id: string, name: string, value: number, amount = 50) {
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
    lastUsedAt: null,
  };
}

test.each(['manual', 'registration'] as const)(
  '%s uses the same ranked local foods without overwriting the recorded menu',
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
          name: '합성 콩 요리',
          foodRef: { kind: 'custom_food', id: 'closename' },
          nutritionSource: 'user_custom',
          nutrientsPerServing: { energyKcal: 31 },
        },
      ]);
      expect(items.slice(1).map(item => mealFoodPortionLabel(item))).toEqual([
        '1인분',
        '1인분',
      ]);
      expect(JSON.stringify(run.photo.requests)).not.toContain(personal);
      expect(JSON.stringify(run.photo.requests)).not.toContain('closename');
    } finally {
      run.close();
    }
  },
);

test.each(['multiple definitions', 'removed before saving'] as const)(
  'keeps true private tie order, never a removed source: %s',
  async mode => {
    const run = await printedMeal('registration', {
      reply: personal,
      labels: async () => {
        if (mode === 'removed before saving')
          await deleteCustomFood(run.database, 'personal');
        return [];
      },
    });
    try {
      await createCustomFood(run.database, myFood('personal', personal, 42));
      if (mode === 'multiple definitions')
        await createCustomFood(run.database, myFood('other', personal, 43, 90));
      await run.run();
      expect((await run.saved())!.meal.menuItems).toMatchObject([
        {
          name: personal,
          foodRef:
            mode === 'multiple definitions'
              ? { kind: 'custom_food', id: 'other' }
              : null,
          nutrientsPerServing: {
            energyKcal: mode === 'multiple definitions' ? 43 : null,
          },
        },
      ]);
    } finally {
      run.close();
    }
  },
);

test('an explicit model brand cannot fill an unverified branded package with no manufacturer column', async () => {
  const tagged = '푸른샘 감자두부';
  const run = await printedMeal('registration', {
    reply: tagged + ' [상표=푸른샘]\n가지',
    extraProducts: [['source-without-maker', tagged, null, 4500], baseFood[1]],
    groups: async () => [],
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
