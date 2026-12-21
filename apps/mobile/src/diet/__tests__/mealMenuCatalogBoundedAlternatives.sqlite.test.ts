import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const reported = '푸른샘 바나나맛우유';
const sibling = ['fresh-eggplant', '가지', null, 2400, 1] as const;
const splitMaker = ['later-structured-maker', '바나나맛우유', 5, 7100] as const;
const original = {
  ...manualMenuItem('기존 기록'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
};

describe.each(['manual', 'registration'] as const)(
  '%s All search candidate selection without tie vetoes',
  trigger => {
    test.each([
      { tied: false, reverse: false },
      { tied: false, reverse: true },
      { tied: true, reverse: false },
      { tied: true, reverse: true },
    ])(
      'persists the same top All search result deterministically (tie=$tied, reversed=$reverse)',
      async ({ tied, reverse }) => {
        const primary = [
          'primary-literal',
          reported,
          tied ? 5 : null,
          49000,
        ] as const;
        const rows = [primary, splitMaker, sibling];
        const run = await printedMeal(trigger, {
          reply: [reported, '가지'].join('\n'),
          photos: 2,
          extraProducts: reverse ? [...rows].reverse() : rows,
          menu: [original],
        });
        try {
          const expected = await searchMealFoods(
            {
              listCustomFoods: async () => [],
              openReference: run.openReference,
            },
            reported,
            'all',
          );
          expect(expected[0]).toMatchObject({ kind: 'public' });
          const expectedCode =
            expected[0]?.kind === 'public' ? expected[0].food.code : null;
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items[0]).toEqual(original);
          expect(items[1]).toMatchObject({
            name: reported,
            foodRef: { kind: 'official_db', code: expectedCode },
            nutritionSource: 'official_db',
          });
          expect(items[2]).toMatchObject({
            name: '가지',
            foodRef: { code: sibling[0] },
          });
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      },
    );
  },
);
