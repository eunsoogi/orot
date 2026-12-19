import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const englishPlus = 'Pepsi Extra Fizz A+C';
const englishMinus = 'Pepsi Extra Fizz A-C';
const koreanPlus = '펩시엑스트라피즈 A+C';
const koreanMinus = '펩시엑스트라피즈 A-C';
const actual = (title: string) =>
  [
    'genuine-bilingual-reference',
    title,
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
const source = {
  kind: 'official_db',
  code: 'genuine-bilingual-reference',
  dataVersion: 'kr-food-2099-01-01',
};
const stored = {
  foodRef: source,
  servingAmount: 200,
  servingUnit: 'ml',
  portion: 1,
  nutrientsPerServing: { energyKcal: 176, fiberG: null },
};

async function visibleTitle(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
  input: string,
  title: string,
) {
  await expect(
    searchMealFoods(
      { listCustomFoods: async () => [], openReference: fixture.openReference },
      input,
      'all',
    ),
  ).resolves.toMatchObject([
    { kind: 'public', food: { code: source.code, name: title } },
  ]);
}

describe.each(['registration', 'manual'] as const)(
  '%s known bilingual product signs',
  trigger => {
    test.each([
      [englishPlus, koreanMinus, englishPlus],
      [englishMinus, koreanPlus, englishMinus],
      [englishPlus, koreanPlus, koreanPlus],
    ])(
      'observed %s and actual All %s keeps the right displayed name %s',
      async (observed, title, expectedName) => {
        const f = await printedMeal(trigger, {
          reply: observed,
          extraProducts: [actual(title)],
        });
        try {
          await visibleTitle(f, observed, title);
          await f.run();
          const items = (await f.saved())?.meal.menuItems;
          expect(items).toMatchObject([{ name: expectedName, ...stored }]);
          expect(items?.[0]).not.toHaveProperty('enteredQuantity');
          expect(items?.[0]).not.toHaveProperty('catalogName');
          expect(f.photo.requests).toHaveLength(1);
        } finally {
          f.close();
        }
      },
    );

    test.each([
      [englishPlus, koreanMinus],
      [koreanMinus, englishPlus],
    ])(
      'different markers %s and %s remain two menu observations with the same real row',
      async (first, second) => {
        const names = [first, second];
        const f = await printedMeal(trigger, {
          reply: names.join('\n'),
          extraProducts: [actual(koreanMinus)],
        });
        try {
          for (const name of names) await visibleTitle(f, name, koreanMinus);
          await f.run();
          const items = (await f.saved())?.meal.menuItems;
          expect(items).toMatchObject(names.map(name => ({ name, ...stored })));
          await f.run();
          expect((await f.saved())?.meal.menuItems).toEqual(items);
          expect(f.photo.requests).toHaveLength(2);
        } finally {
          f.close();
        }
      },
    );

    test('known same mark spelling remains one item', async () => {
      const f = await printedMeal(trigger, {
        reply: [englishPlus, koreanPlus].join('\n'),
        extraProducts: [actual(koreanPlus)],
      });
      try {
        await visibleTitle(f, englishPlus, koreanPlus);
        await visibleTitle(f, koreanPlus, koreanPlus);
        await f.run();
        expect((await f.saved())?.meal.menuItems).toMatchObject([
          { name: koreanPlus, ...stored },
        ]);
        expect(f.photo.requests).toHaveLength(1);
      } finally {
        f.close();
      }
    });

    test('keeps an opposite-marker previously edited item and adds the distinct observation', async () => {
      const previous = {
        ...manualMenuItem(koreanMinus),
        enteredQuantity: { value: 76, unit: 'ml' as const },
        portion: 0.5,
      };
      const f = await printedMeal(trigger, {
        reply: englishPlus,
        menu: [previous],
        extraProducts: [actual(koreanMinus)],
      });
      try {
        await visibleTitle(f, englishPlus, koreanMinus);
        await f.run();
        const items = (await f.saved())?.meal.menuItems;
        expect(items).toHaveLength(2);
        expect(items?.[0]).toEqual(previous);
        expect(items?.[1]).toMatchObject({ name: englishPlus, ...stored });
        expect(items?.[1]).not.toHaveProperty('enteredQuantity');
        expect(f.photo.requests).toHaveLength(1);
      } finally {
        f.close();
      }
    });
  },
);
