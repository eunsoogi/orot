import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const yogurt = '요구르트';
const flavoredJelly = '요구르트맛 젤리';
const printedMilk = '푸른샘 바나나맛우유';
const plain = [
  'plain-yogurt',
  yogurt,
  null,
  7900,
  2,
  '120g',
  '30g',
  7,
  8,
] as const;
const milk = [
  'firm-milk',
  printedMilk,
  5,
  7100,
  2,
  '240g',
  '30g',
  undefined,
  8,
] as const;
const rival = [
  'firm-milk-rival',
  printedMilk,
  5,
  9100,
  2,
  '240g',
  '30g',
  undefined,
  8,
] as const;
const jelly = [
  'jelly',
  flavoredJelly,
  null,
  38000,
  2,
  '120g',
  '30g',
  7,
] as const;
const retained = {
  ...manualMenuItem('기존 식사'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
};

describe.each(['registration', 'manual'] as const)(
  '%s automatic reference identity',
  trigger => {
    test.each([
      [yogurt, null, null],
      [flavoredJelly, 'jelly', 114],
    ] as const)(
      'uses the consumed product, not only its flavor: %s',
      async (reply, code, kcal) => {
        const run = await printedMeal(trigger, {
          reply,
          extraProducts: [jelly],
          menu: [retained],
        });
        try {
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items[0]).toEqual(retained);
          expect(items[1]).toMatchObject({
            name: reply,
            foodRef: code ? { code } : null,
            nutrientsPerServing: { energyKcal: kcal },
          });
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      },
    );

    test.each([
      [yogurt, '요거트맛 젤리', null],
      [yogurt, '요구르트 풍미 젤리', null],
      ['요거트맛 젤리', '요거트맛 젤리', 114],
    ] as const)(
      'checks the carried food, including representative aliases: %s / %s',
      async (reply, label, kcal) => {
        const run = await printedMeal(trigger, {
          reply,
          extraProducts: [
            ['alias-jelly', label, null, 38000, 2, '120g', '30g', 7],
          ],
          menu: [retained],
        });
        try {
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items[0]).toEqual(retained);
          expect(items[1]).toMatchObject({
            name: reply,
            foodRef: kcal === null ? null : { code: 'alias-jelly' },
            nutrientsPerServing: { energyKcal: kcal },
          });
        } finally {
          run.close();
        }
      },
    );

    test.each([
      {
        labels: [printedMilk],
        rows: [plain, milk],
        name: printedMilk,
        code: 'firm-milk',
        kcal: 21.3,
        complete: true,
        photos: 1,
      },
      {
        labels: [printedMilk],
        rows: [rival, plain, milk],
        name: printedMilk,
        code: null,
        kcal: null,
        complete: true,
        photos: 1,
      },
      {
        labels: [printedMilk],
        rows: [milk, plain, rival],
        name: printedMilk,
        code: null,
        kcal: null,
        complete: true,
        photos: 1,
      },
      {
        labels: ['푸른샘', '바나나맛우유'],
        rows: [plain, milk],
        name: yogurt,
        code: 'plain-yogurt',
        kcal: 23.7,
        complete: true,
        photos: 1,
      },
      {
        labels: [printedMilk],
        rows: [plain, milk],
        name: yogurt,
        code: 'plain-yogurt',
        kcal: 23.7,
        complete: false,
        photos: 1,
      },
      {
        labels: [printedMilk],
        rows: [plain, milk],
        name: yogurt,
        code: 'plain-yogurt',
        kcal: 23.7,
        complete: true,
        photos: 2,
      },
    ])(
      'only uses one complete literal package and a resolved nutrition reference (%#)',
      async ({ labels, rows, name, code, kcal, complete, photos }) => {
        const run = await printedMeal(trigger, {
          reply: yogurt,
          photos,
          extraProducts: rows,
          groups: async ids =>
            ids.map((photoId, i) => ({
              photoId,
              complete,
              lines: i ? ['별도 표시 문구'] : labels,
            })),
          menu: [retained],
        });
        try {
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items[0]).toEqual(retained);
          expect(items[1]).toMatchObject({
            name,
            foodRef: code ? { code } : null,
            nutrientsPerServing: { energyKcal: kcal },
          });
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      },
    );
  },
);
