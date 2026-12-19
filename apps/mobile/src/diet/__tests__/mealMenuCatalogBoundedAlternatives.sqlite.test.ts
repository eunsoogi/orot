import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const reported = '푸른샘 바나나맛우유';
const sibling = ['fresh-eggplant', '가지', null, 2400, 1] as const;
const splitMaker = ['later-structured-maker', '바나나맛우유', 5, 7100] as const;
const original = {
  ...manualMenuItem('기존 기록'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
};

describe.each(['manual', 'registration'] as const)(
  '%s bounded automatic candidate selection',
  trigger => {
    test.each([
      { tied: false, reverse: false },
      { tied: false, reverse: true },
      { tied: true, reverse: false },
      { tied: true, reverse: true },
    ])(
      'evaluates a structured candidate hidden from the first page (tie=$tied, reversed=$reverse)',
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
          groups: async ids =>
            ids.map(photoId => ({
              photoId,
              complete: true,
              lines: ['별도 표시 문구'],
            })),
          extraProducts: reverse ? [...rows].reverse() : rows,
          menu: [original],
        });
        try {
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items[0]).toEqual(original);
          expect(items[1]).toMatchObject({
            name: reported,
            foodRef: tied ? null : { code: splitMaker[0] },
            nutrientsPerServing: { energyKcal: tied ? null : 21.3 },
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
