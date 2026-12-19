import { catalogSimilarity } from '../mealMenuCatalogSimilarity';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const original = '포테토칩 오리지널';
const cheese = '포테토칩 트리플치즈맛';

test('known repeated spellings collapse before lookup, but explicit variants remain separate', async () => {
  const fixture = await printedMeal('manual', {
    reply: ['포테도치', original, cheese].join('\n'),
  });
  try {
    await fixture.run();
    expect(
      (await fixture.saved())?.meal.menuItems.map(item => [
        item.name,
        item.foodRef,
      ]),
    ).toEqual([
      [original, expect.objectContaining({ code: 'potato-original' })],
      [cheese, expect.objectContaining({ code: 'potato-cheese' })],
    ]);
    expect(fixture.photo.requests).toHaveLength(1);
  } finally {
    fixture.close();
  }
});

test.each(['registration', 'manual'] as const)(
  '%s known snack alias is searched only after empty raw All and respects the existing serving',
  async trigger => {
    const reply = '포테도치 감자칩 [상표=농심]';
    const fixture = await printedMeal(trigger, { reply });
    try {
      const choices = (query: string) =>
        searchMealFoods(
          {
            listCustomFoods: async () => [],
            openReference: fixture.openReference,
          },
          query,
          'all',
        );
      await expect(choices('포테도치 감자칩')).resolves.toEqual([]);
      await expect(choices(original)).resolves.toMatchObject([
        { kind: 'public', food: { code: 'potato-original' } },
      ]);
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: original,
          foodRef: { code: 'potato-original' },
          servingAmount: 30,
          servingUnit: 'g',
          portion: 1,
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('an ambiguous flavor qualifier does not become Original when the raw lookup is empty', async () => {
  const fixture = await printedMeal('manual', {
    reply: '포테도치 감자칩 (트러플-맛) [상표=농심]',
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: '포테도치 감자칩', foodRef: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('empty raw iced coffee can query its existing liquid category and keep the recognized name', async () => {
  const reply = '아이스커피';
  const fixture = await printedMeal('registration', {
    reply,
    menu: [manualMenuItem('사용자 직접 메뉴')],
    extraProducts: [
      ['sole-liquid', '커피', null, 1000, 2, '200mL', '30mL', 14, 15, null, 16],
    ],
  });
  try {
    const choices = (query: string) =>
      searchMealFoods(
        {
          listCustomFoods: async () => [],
          openReference: fixture.openReference,
        },
        query,
        'all',
      );
    await expect(choices(reply)).resolves.toEqual([]);
    await expect(choices('액상커피')).resolves.toMatchObject([
      { kind: 'public', food: { code: 'sole-liquid' } },
    ]);
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: '사용자 직접 메뉴', foodRef: null },
      {
        name: reply,
        foodRef: { code: 'sole-liquid' },
        servingAmount: 30,
        servingUnit: 'ml',
        nutrientsPerServing: { energyKcal: 3 },
        portion: 1,
      },
    ]);
  } finally {
    fixture.close();
  }
});

test('already returned low-scoring keyword rows still compare real shared similarity across makers', async () => {
  const query = '검증합성부드러운현미인절미';
  const fixture = await printedMeal('manual', {
    reply: query,
    extraProducts: [
      ['early-weak', query + ' 한입팩', 4, 41000],
      ['later-strong', query + ' 간식', 3, 36500],
    ],
  });
  try {
    const offered = await searchMealFoods(
      { listCustomFoods: async () => [], openReference: fixture.openReference },
      query,
      'all',
    );
    const [first, second] = offered;
    if (first?.kind !== 'public' || second?.kind !== 'public')
      throw Error('Expected real catalog choices');
    expect([first.food.code, second.food.code]).toEqual([
      'early-weak',
      'later-strong',
    ]);
    expect(catalogSimilarity(query, second.food)).toBeGreaterThan(
      catalogSimilarity(query, first.food),
    );
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems[0]).toMatchObject({
      foodRef: { kind: 'official_db', code: 'later-strong' },
      nutrientsPerServing: { energyKcal: 109.5 },
    });
  } finally {
    fixture.close();
  }
});
