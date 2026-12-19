import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../../nutritionReference/nutritionReferenceQuery';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const cold = '아이스커피';
const liquidCategory = '액상커피';
const previous = {
  ...manualMenuItem('기존 기록'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
};
const coffee = (
  code: string,
  kcal: number,
  maker: number | null = null,
  weight = '200mL',
) => [code, '커피', maker, kcal, 2, weight, '30mL', 14, 15, null, 16] as const;

type CoffeeFixture = Awaited<ReturnType<typeof printedMeal>>;

async function visibleOfficialCodes(run: CoffeeFixture, query: string) {
  const results = await searchMealFoods(
    { listCustomFoods: async () => [], openReference: run.openReference },
    query,
    'all',
  );
  return results.flatMap(result =>
    result.kind === 'public' ? [result.food.code] : [],
  );
}

async function expectSavedCoffee(
  run: CoffeeFixture,
  code: string,
  energyKcal: number,
) {
  await run.run();
  const items = (await run.saved())!.meal.menuItems;
  expect(items).toHaveLength(2);
  expect(items[0]).toEqual(previous);
  expect(items[1]).toMatchObject({
    name: cold,
    foodRef: { kind: 'official_db', code },
    nutrientsPerServing: { energyKcal },
    servingAmount: 30,
    servingUnit: 'ml',
    portion: 1,
  });
  expect(run.photo.requests).toHaveLength(1);
}

describe.each(['manual', 'registration'] as const)(
  '%s generic liquid coffee ranking',
  trigger => {
    test.each([
      {
        name: 'different nutrients',
        rows: [coffee('a', 1000), coffee('b', 5000)],
        stronger: null,
      },
      {
        name: 'same normalized facts',
        rows: [coffee('b', 1000), coffee('a', 1000, null, '200 ml')],
        stronger: null,
      },
      {
        name: 'different package quantities',
        rows: [coffee('a', 1000), coffee('b', 1000, null, '250mL')],
        stronger: null,
      },
      {
        name: 'a stronger unbranded hit beside a maker row',
        rows: [coffee('b', 5000, 5), coffee('a', 1000)],
        stronger: 'a',
      },
      {
        name: 'only one returned row',
        rows: [coffee('a', 1000)],
        stronger: null,
      },
      {
        name: 'same maker without maker evidence',
        rows: [coffee('a', 1000, 5), coffee('b', 5000, 5)],
        stronger: null,
      },
    ])(
      'links the highest real All result for $name',
      async ({ rows, stronger }) => {
        for (const candidates of [rows, [...rows].reverse()]) {
          const run = await printedMeal(trigger, {
            reply: cold,
            extraProducts: candidates,
            menu: [previous],
          });
          try {
            expect(await visibleOfficialCodes(run, cold)).toEqual([]);
            // The bounded All page is ordered by the real retrieval, not row
            // code or an extra nutrition, package weight, or maker filter.
            expect(await visibleOfficialCodes(run, liquidCategory)).toEqual(
              candidates.map(row => row[0]),
            );
            const [code, , , kcalHundredths] = stronger
              ? candidates.find(row => row[0] === stronger)!
              : candidates[0]!;
            await expectSavedCoffee(run, code, (kcalHundredths * 30) / 10_000);
          } finally {
            run.close();
          }
        }
      },
    );

    test.each([
      { count: 30, disagree: false, strong: false },
      { count: 30, disagree: true, strong: false },
      { count: 31, disagree: false, strong: false },
      { count: 31, disagree: true, strong: false },
      { count: 31, disagree: true, strong: true },
    ])(
      'uses the actual bounded All page (rows=$count, disagree=$disagree, stronger=$strong)',
      async ({ count, disagree, strong }) => {
        const generic = Array.from({ length: count }, (_, index) =>
          coffee(
            'coffee-' + String(index).padStart(2, '0'),
            disagree && index === count - 1 ? 5000 : 1000,
          ),
        );
        const exact = [
          'independent-exact',
          cold,
          null,
          4200,
          2,
          '200mL',
          '30mL',
          14,
          15,
          null,
          16,
        ] as const;
        for (const rows of [generic, [...generic].reverse()]) {
          const run = await printedMeal(trigger, {
            reply: cold,
            extraProducts: strong ? [...rows, exact] : rows,
            menu: [previous],
          });
          try {
            expect(await visibleOfficialCodes(run, cold)).toEqual(
              strong ? [exact[0]] : [],
            );
            if (strong) {
              await expectSavedCoffee(run, exact[0], 12.6);
            } else {
              const visibleCodes = await visibleOfficialCodes(
                run,
                liquidCategory,
              );
              expect(visibleCodes).toEqual(
                rows
                  .slice(0, NUTRITION_REFERENCE_RESULT_LIMIT)
                  .map(row => row[0]),
              );
              const [code, , , kcalHundredths] = rows[0]!;
              await expectSavedCoffee(
                run,
                code,
                (kcalHundredths * 30) / 10_000,
              );
            }
          } finally {
            run.close();
          }
        }
      },
    );
  },
);
