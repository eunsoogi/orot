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
      [yogurt, 'jelly', 114],
      [flavoredJelly, 'jelly', 114],
    ] as const)(
      'separates the recognized food label from the actual All reference: %s',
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
            foodRef: { kind: 'official_db', code },
            nutrientsPerServing: { energyKcal: kcal },
          });
          expect(items[1]?.enteredQuantity).toBeUndefined();
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      },
    );

    test.each([
      [yogurt, '요거트맛 젤리', 114],
      [yogurt, '요구르트 풍미 젤리', 114],
      ['요거트맛 젤리', '요거트맛 젤리', 114],
    ] as const)(
      'retains the observed form when an All representative alias supplies a reference: %s / %s',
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
            foodRef: { kind: 'official_db', code: 'alias-jelly' },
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
        code: 'firm-milk-rival',
        kcal: 27.3,
        complete: true,
        photos: 1,
      },
      {
        labels: [printedMilk],
        rows: [milk, plain, rival],
        name: printedMilk,
        code: 'firm-milk',
        kcal: 21.3,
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
      'complete literal proof may refine the name; the final All reference owns nutrition (%#)',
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
          expect(items[1]?.enteredQuantity).toBeUndefined();
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      },
    );
  },
);
