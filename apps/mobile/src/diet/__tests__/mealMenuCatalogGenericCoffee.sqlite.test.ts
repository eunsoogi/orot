import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const cold = '아이스커피';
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

describe.each(['manual', 'registration'] as const)(
  '%s generic liquid coffee ranking',
  trigger => {
    test.each([
      {
        name: 'different nutrients',
        rows: [coffee('a', 1000), coffee('b', 5000)],
        code: null,
        kcal: null,
      },
      {
        name: 'same normalized facts',
        rows: [coffee('b', 1000), coffee('a', 1000, null, '200 ml')],
        code: 'a',
        kcal: 3,
      },
      {
        name: 'different quantity',
        rows: [coffee('a', 1000), coffee('b', 1000, null, '250mL')],
        code: null,
        kcal: null,
      },
      {
        name: 'only eligible unbranded',
        rows: [coffee('b', 5000, 5), coffee('a', 1000)],
        code: 'a',
        kcal: 3,
      },
      {
        name: 'only one eligible row',
        rows: [coffee('a', 1000)],
        code: 'a',
        kcal: 3,
      },
      {
        name: 'same maker, no maker evidence',
        rows: [coffee('a', 1000, 5), coffee('b', 5000, 5)],
        code: null,
        kcal: null,
      },
    ])('does not guess a reference for $name', async ({ rows, code, kcal }) => {
      for (const candidates of [rows, [...rows].reverse()]) {
        const run = await printedMeal(trigger, {
          reply: cold,
          extraProducts: candidates,
          menu: [previous],
        });
        try {
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items[0]).toEqual(previous);
          expect(items[1]).toMatchObject({
            name: cold,
            foodRef: code ? { code } : null,
            nutrientsPerServing: { energyKcal: kcal },
            ...(code
              ? { servingAmount: 30, servingUnit: 'ml', portion: 1 }
              : {}),
          });
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      }
    });

    test.each([
      { count: 30, disagree: false, strong: false, code: 'coffee-00', kcal: 3 },
      { count: 30, disagree: true, strong: false, code: null, kcal: null },
      { count: 31, disagree: false, strong: false, code: null, kcal: null },
      { count: 31, disagree: true, strong: false, code: null, kcal: null },
      {
        count: 31,
        disagree: true,
        strong: true,
        code: 'independent-exact',
        kcal: 12.6,
      },
    ])(
      'keeps the sentinel out of ranking (rows=$count, disagree=$disagree, stronger=$strong)',
      async ({ count, disagree, strong, code, kcal }) => {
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
            await run.run();
            const items = (await run.saved())!.meal.menuItems;
            expect(items[0]).toEqual(previous);
            expect(items[1]).toMatchObject({
              name: cold,
              foodRef: code ? { code } : null,
              nutrientsPerServing: { energyKcal: kcal },
              ...(code
                ? { servingAmount: 30, servingUnit: 'ml', portion: 1 }
                : {}),
            });
            expect(run.photo.requests).toHaveLength(1);
          } finally {
            run.close();
          }
        }
      },
    );
  },
);
