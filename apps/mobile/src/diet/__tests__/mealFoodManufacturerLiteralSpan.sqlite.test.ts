import '../testSupport/mockMealPhotoNative';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import {
  food,
  manualFoodReferenceFixture,
} from '../testSupport/manualFoodReferenceFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const base = '검증두부';
const recorded = {
  ...manualMenuItem('유지할 합성 차'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml' as const,
  portion: 0.76,
};

describe.each(['registration', 'manual'] as const)(
  '%s preserves a marked literal even when an unrelated row carries a maker field',
  trigger => {
    test.each([
      ['+', false],
      ['+', true],
      ['-', false],
      ['-', true],
    ] as const)(
      'keeps the exact marked source: %s reverse=%s',
      async (sign, reverse) => {
        const query = base + ' 푸른샘' + sign;
        const rows = [
          ['exact-foreign', query, 4, 12000, 2, '200g', '30g'],
          ['invalid-derived-product', base + '푸', 5, 24000, 2, '200g', '30g'],
          ['bare-verified-maker', base, 5, 5600, 2, '200g', '30g'],
        ] as const;
        const fixture = await printedMeal(trigger, {
          reply: query,
          menu: [recorded],
          extraProducts: reverse ? [...rows].reverse() : rows,
          labels: async () => [query + ' 200g'],
        });
        try {
          for (const typed of [query, query + ' 200g']) {
            const offered = await searchMealFoods(
              {
                listCustomFoods: async () => [],
                openReference: fixture.openReference,
              },
              typed,
              'all',
            );
            const codes = offered.flatMap(row =>
              row.kind === 'public' ? [row.food.code] : [],
            );
            expect(codes[0]).toBe('exact-foreign');
            expect(codes).toEqual(
              expect.arrayContaining([
                'invalid-derived-product',
                'bare-verified-maker',
              ]),
            );
          }
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items[0]).toEqual(recorded);
          expect(items).toHaveLength(2);
          expect(items[1]).toMatchObject({
            name: query,
            foodRef: {
              kind: 'official_db',
              code: 'exact-foreign',
              dataVersion: 'kr-food-2099-01-01',
            },
            servingAmount: 30,
            servingUnit: 'g',
            portion: 1,
            nutrientsPerServing: { energyKcal: 36 },
          });
          expect(items[1]).not.toHaveProperty('enteredQuantity');
          expect(fixture.photo.requests).toHaveLength(1);
          expect(JSON.stringify(fixture.photo.requests)).not.toContain(
            recorded.name,
          );
        } finally {
          fixture.close();
        }
      },
    );
  },
);

test.each(['Extra Fizz 저지방 검증두부', '저지방 검증두부 Extra Fizz'])(
  'a verified multiword alias preserves the entire product remainder: %s',
  async query => {
    const fixture = await manualFoodReferenceFixture('trigram', [
      food('literal', query, { company: '다른회사', kind: 2 }),
      food('true-product', '저지방 검증두부', {
        company: 'Extra Fizz',
        kind: 2,
      }),
      food('different-product', '검증두부', { company: 'Extra Fizz', kind: 2 }),
    ]);
    try {
      const offered = await searchMealFoods(fixture.sources, query, 'all');
      const codes = offered.flatMap(row =>
        row.kind === 'public' ? [row.food.code] : [],
      );
      expect(codes[0]).toBe('true-product');
      expect(codes).toEqual(
        expect.arrayContaining(['literal', 'different-product']),
      );
    } finally {
      fixture.db.close();
    }
  },
);
