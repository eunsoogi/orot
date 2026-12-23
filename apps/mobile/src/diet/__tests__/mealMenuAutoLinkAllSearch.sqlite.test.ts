import { mealNutritionTotals } from '@orot/domain';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const row = (
  code: string,
  name: string,
  kcal: number | null,
  kind: number,
  serving: string,
  maker: number | null = null,
  basisId = 2,
  categoryId?: number,
) =>
  [
    code,
    name,
    maker,
    kcal,
    kind,
    serving,
    serving,
    undefined,
    categoryId,
    null,
    basisId,
  ] as const;

const syntheticRows = [
  row('ramen', '라면', 12000, 0, '400g'),
  row('kimchi-stew', '김치찌개', 4500, 0, '300g'),
  row('iced-coffee', '아이스 커피', 1500, 2, '240ml', 14, 16, 15),
  row('banana-milk-a', '빙그레 바나나맛우유', 21000, 2, '240ml', 9, 16, 15),
  row('banana-milk-b', '빙그레 바나나맛우유', 26000, 2, '240ml', 11, 16, 15),
  row('crunch-bar', '오롯 크런치바', 18000, 2, '40g', 3),
  row('choco-cookie', '합성 초코 쿠키', 22000, 2, '50g', 3),
  row('null-energy', '무영양 합성국', null, 0, '200g'),
  row('mismatch-display', '오롯 특별 도시락 (순한맛)', 30000, 2, '350g', 3),
  row('tie-first', '동점 합성 간식', 11000, 2, '30g', 3),
  row('tie-second', '동점 합성 간식', 29000, 2, '30g', 4),
];

const topPublicCode = async (
  openReference: Awaited<ReturnType<typeof printedMeal>>['openReference'],
  query: string,
) => {
  const results = await searchMealFoods(
    { listCustomFoods: async () => [], openReference },
    query,
    'all',
  );
  return results[0]?.kind === 'public' ? results[0].food.code : null;
};

test('links general dishes, branded foods, and joined or spaced spellings like All search', async () => {
  const queries = [
    '라면',
    '김치찌개',
    '아이스 커피',
    '빙그레 바나나맛우유',
    '빙그레 바나나맛 우유',
    '오롯 크런치바',
    '합성초코쿠키',
    '합성 초코 쿠키',
  ];
  const f = await printedMeal('registration', {
    reply: queries.join('\n'),
    extraProducts: syntheticRows,
  });
  try {
    const expected = await Promise.all(
      queries.map(query => topPublicCode(f.openReference, query)),
    );
    await f.run();
    const items = (await f.saved())!.meal.menuItems;
    const codes = items.map(item =>
      item.foodRef?.kind === 'official_db' ? item.foodRef.code : null,
    );
    expect(codes).toEqual([
      'ramen',
      'kimchi-stew',
      'iced-coffee',
      'banana-milk-a',
      'crunch-bar',
      'choco-cookie',
    ]);
    expect(expected.slice(0, 3)).toEqual([
      'ramen',
      'kimchi-stew',
      'iced-coffee',
    ]);
    expect(expected[3]).toBe('banana-milk-a');
    expect(expected[4]).toBe('banana-milk-a');
    expect(expected[6]).toBe('choco-cookie');
    expect(expected[7]).toBe('choco-cookie');
    expect(items.every(item => item.portion === 1)).toBe(true);
    expect(items[2]).toMatchObject({
      servingAmount: 240,
      servingUnit: 'ml',
      nutrientsPerServing: { energyKcal: 36, sodiumMg: null },
    });
    expect(mealNutritionTotals(items)?.energyKcal.value).toBeGreaterThan(0);
    expect(JSON.stringify(f.photo.requests)).not.toContain('banana-milk-a');
  } finally {
    f.close();
  }
});

test('keeps null nutrients, accepts display differences, and resolves ties deterministically', async () => {
  const first = await printedMeal('manual', {
    reply:
      '무영양 합성국\n오롯 특별 도시락\n동점 합성 간식\n존재하지않는합성음식',
    extraProducts: syntheticRows,
  });
  const second = await printedMeal('registration', {
    reply: '동점 합성 간식',
    extraProducts: syntheticRows,
  });
  try {
    await first.run();
    await second.run();
    const items = (await first.saved())!.meal.menuItems;
    expect(items[0]).toMatchObject({
      name: '무영양 합성국',
      foodRef: { kind: 'official_db', code: 'null-energy' },
      nutritionSource: 'official_db',
      servingAmount: 200,
      servingUnit: 'g',
      nutrientsPerServing: { energyKcal: null, proteinG: null },
    });
    expect(items[1]).toMatchObject({
      foodRef: { kind: 'official_db', code: 'mismatch-display' },
    });
    expect(items[2]).toMatchObject({
      foodRef: { kind: 'official_db', code: 'tie-first' },
      nutrientsPerServing: { energyKcal: 33 },
    });
    expect(items[3]).toMatchObject({
      name: '존재하지않는합성음식',
      foodRef: null,
      nutritionSource: null,
      nutrientsPerServing: { energyKcal: null },
    });
    expect((await second.saved())!.meal.menuItems[0]).toMatchObject({
      foodRef: { kind: 'official_db', code: 'tie-first' },
    });
  } finally {
    first.close();
    second.close();
  }
});
