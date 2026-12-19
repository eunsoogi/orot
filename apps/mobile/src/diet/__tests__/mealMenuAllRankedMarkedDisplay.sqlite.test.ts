import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const withPlus = '별빛 탄산250 A+C';
const withMinus = '별빛 탄산250 A-C';
const unmarked = '별빛 탄산250 AC';
const dotted = '별빛 탄산250 A.C.E';
const noDots = '별빛 탄산250 ACE';
const product = (name: string) =>
  [
    'actual-source',
    name,
    3,
    8800,
    2,
    '250mL',
    '200mL',
    undefined,
    15,
    null,
    16,
  ] as const;

type Fixture = Awaited<ReturnType<typeof printedMeal>>;
const all = (fixture: Fixture, query: string) =>
  searchMealFoods(
    { listCustomFoods: async () => [], openReference: fixture.openReference },
    query,
    'all',
  );
const ref = {
  kind: 'official_db',
  code: 'actual-source',
  dataVersion: 'kr-food-2099-01-01',
};
const savedNutrition = {
  foodRef: ref,
  servingAmount: 200,
  servingUnit: 'ml',
  portion: 1,
  nutrientsPerServing: { energyKcal: 176, fiberG: null },
};

describe.each(['registration', 'manual'] as const)(
  '%s observed literal product marks',
  trigger => {
    test.each([
      [withPlus, withMinus, withPlus],
      [withMinus, withPlus, withMinus],
      [withPlus, unmarked, withPlus],
      [unmarked, withPlus, unmarked],
      [withPlus, withPlus, withPlus],
      [dotted, noDots, noDots],
    ])(
      'recognizes %s, links actual All %s, displays %s',
      async (observed, source, shown) => {
        const fixture = await printedMeal(trigger, {
          reply: observed,
          extraProducts: [product(source)],
        });
        try {
          const offered = await all(fixture, observed);
          expect(offered.map(item => [item.kind, item.food.name])).toEqual([
            ['public', source],
          ]);
          await fixture.run();
          const items = (await fixture.saved())?.meal.menuItems;
          expect(items).toMatchObject([{ name: shown, ...savedNutrition }]);
          expect(items?.[0]).not.toHaveProperty('enteredQuantity');
          expect(items?.[0]).not.toHaveProperty('catalogName');
          expect(fixture.photo.requests).toHaveLength(1);
        } finally {
          fixture.close();
        }
      },
    );

    test('a previous manually named opposite mark cannot swallow the new observed name', async () => {
      const retained = {
        ...manualMenuItem(withMinus),
        enteredQuantity: { value: 76, unit: 'ml' as const },
        portion: 0.5,
      };
      const fixture = await printedMeal(trigger, {
        reply: withPlus,
        menu: [retained],
        extraProducts: [product(withMinus)],
      });
      try {
        expect((await all(fixture, withPlus))[0]?.food).toMatchObject({
          code: ref.code,
          name: withMinus,
        });
        await fixture.run();
        const items = (await fixture.saved())?.meal.menuItems;
        expect(items).toHaveLength(2);
        expect(items?.[0]).toEqual(retained);
        expect(items?.[1]).toMatchObject({ name: withPlus, ...savedNutrition });
        expect(items?.[1]).not.toHaveProperty('enteredQuantity');
        expect(items?.[1]).not.toHaveProperty('catalogName');
        expect(fixture.photo.requests).toHaveLength(1);
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toEqual(items);
        expect(fixture.photo.requests).toHaveLength(2);
      } finally {
        fixture.close();
      }
    });
  },
);
