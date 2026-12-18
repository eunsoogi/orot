import { searchMealFoods } from '../mealFoodSearch';
import {
  codes,
  food,
  manualFoodReferenceFixture as fixture,
} from '../testSupport/manualFoodReferenceFixture';

function withRepresentative(
  code: string,
  name: string,
  representative = '된장국',
  kind = 0,
) {
  return {
    ...food(code, name, { kind, kcal: 0 }),
    representative,
    representativeSearchName: representative,
  };
}

test.each(['all', 'dish'] as const)(
  '%s lookup offers only real prepared variants for a verified family typo',
  async filter => {
    const f = await fixture('trigram', [
      withRepresentative('mallow', '된장국_아욱'),
      withRepresentative('tofu', '된장국 (두부)'),
      withRepresentative('powder', '된장국_분말'),
      withRepresentative('seasoning', '된장국_양념'),
      withRepresentative('competing-dish', '된장국_김치찌개'),
      withRepresentative('mixed-label', '콩비지와 된장국'),
      withRepresentative('unverified-rep', '된장국_무', '무국'),
      withRepresentative('processed-family', '된장국_아욱', '된장국', 2),
    ]);
    try {
      const results = await searchMealFoods(f.sources, '된장굳', filter);
      expect(codes(results)).toEqual(['mallow', 'tofu']);
      expect(results.map(value => value.food.name)).toEqual([
        '된장국_아욱',
        '된장국 (두부)',
      ]);
      expect(results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            food: expect.objectContaining({
              representativeName: '된장국',
              dataVersion: 'test-public-v1',
              nutrients: expect.objectContaining({
                energyKcal: 0,
                sodiumMg: null,
              }),
            }),
          }),
        ]),
      );
      expect(
        codes(await searchMealFoods(f.sources, '된장굳 두부', filter)),
      ).toEqual(['tofu']);
    } finally {
      f.db.close();
    }
  },
);

test('a strong full-name spelling match does not also append representative variants', async () => {
  const f = await fixture('trigram', [
    withRepresentative('catalog-base', '된장국'),
    withRepresentative('mallow', '된장국_아욱'),
  ]);
  try {
    expect(codes(await searchMealFoods(f.sources, '된장굳', 'dish'))).toEqual([
      'catalog-base',
    ]);
  } finally {
    f.db.close();
  }
});
