import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const original = '포테토칩 오리지널';

test.each(['registration', 'manual'] as const)(
  '%s uses the existing recognized producer in a spelling fallback that would otherwise be crowded out',
  async trigger => {
    const query = '포테도치 감자칩';
    const extraProducts = Array.from(
      { length: 30 },
      (_, index) => ['decoy-' + index, original, 3, 21000] as const,
    );
    const fixture = await printedMeal(trigger, {
      reply: query + ' [상표=농심]',
      extraProducts,
    });
    try {
      const choices = (value: string) =>
        searchMealFoods(
          {
            listCustomFoods: async () => [],
            openReference: fixture.openReference,
          },
          value,
          'all',
        );
      await expect(choices(query)).resolves.toEqual([]);
      const decoys = await choices(original);
      expect(decoys).toHaveLength(30);
      expect(
        decoys.every(
          row => row.kind === 'public' && row.food.manufacturer === '합성회사',
        ),
      ).toBe(true);
      await expect(choices('농심 ' + original)).resolves.toMatchObject([
        {
          kind: 'public',
          food: { code: 'potato-original', manufacturer: '(주)농심' },
        },
      ]);
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: original,
          foodRef: { kind: 'official_db', code: 'potato-original' },
          nutrientsPerServing: { energyKcal: 150 },
          servingAmount: 30,
          servingUnit: 'g',
        },
      ]);
      expect(fixture.photo.requests).toHaveLength(1);
    } finally {
      fixture.close();
    }
  },
);

test('recognized maker in a fallback cannot replace an actual raw All winner', async () => {
  const query = '포테도치 감자칩';
  const fixture = await printedMeal('manual', {
    reply: query + ' [상표=농심]',
    extraProducts: [['literal-current', query, 3, 11000]],
  });
  try {
    await expect(
      searchMealFoods(
        {
          listCustomFoods: async () => [],
          openReference: fixture.openReference,
        },
        query,
        'all',
      ),
    ).resolves.toMatchObject([
      { kind: 'public', food: { code: 'literal-current' } },
    ]);
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        foodRef: { code: 'literal-current' },
        nutrientsPerServing: { energyKcal: 33 },
      },
    ]);
    expect(fixture.photo.requests).toHaveLength(1);
  } finally {
    fixture.close();
  }
});

test.each(['registration', 'manual'] as const)(
  '%s keeps the unseen maker out of the menu name while linking its full genuine reference',
  async trigger => {
    const query = '검증두부';
    const catalogName = '다른회사 검증두부';
    const fixture = await printedMeal(trigger, {
      reply: query,
      extraProducts: [['only-returned-maker', catalogName, 4, 12000]],
    });
    try {
      await expect(
        searchMealFoods(
          {
            listCustomFoods: async () => [],
            openReference: fixture.openReference,
          },
          query,
          'all',
        ),
      ).resolves.toMatchObject([
        {
          kind: 'public',
          food: { code: 'only-returned-maker', name: catalogName },
        },
      ]);
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: query,
          foodRef: { kind: 'official_db', code: 'only-returned-maker' },
          nutrientsPerServing: { energyKcal: 36 },
          servingAmount: 30,
          servingUnit: 'g',
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each(['registration', 'manual'] as const)(
  '%s keeps actual iced coffee display while retaining a verified liquid row with maker metadata',
  async trigger => {
    const query = '아이스커피';
    const fixture = await printedMeal(trigger, {
      reply: query,
      extraProducts: [
        [
          'literal-liquid-with-maker',
          '커피',
          5,
          5000,
          2,
          '200mL',
          '30mL',
          14,
          15,
          null,
          16,
        ],
      ],
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: query,
          foodRef: { kind: 'official_db', code: 'literal-liquid-with-maker' },
          nutrientsPerServing: { energyKcal: 15 },
          servingAmount: 30,
          servingUnit: 'ml',
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);
