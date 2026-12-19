import { mealFoodPortionLabel } from '../mealFoodDisplay';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const visible = '빙그레 바나나맛 우유';
const oldClaim = '서울우유요구르트';
const row = (code: string, maker: number, fiber: number | null) =>
  [
    code,
    visible,
    maker,
    8700,
    2,
    '240g',
    '200g',
    undefined,
    undefined,
    fiber,
  ] as const;

describe.each(['manual', 'registration'] as const)(
  '%s verified package nutrition',
  trigger => {
    test.each([
      ['missing vs positive', null, 230],
      ['positive vs missing', 230, null],
      ['missing vs measured zero', null, 0],
      ['equivalent nutrition', null, null],
    ] as const)(
      'uses the first true All tie and keeps only its nutrients (%s)',
      async (_label, left, right) => {
        const fixture = await printedMeal(trigger, {
          reply: visible,
          extraProducts: [
            row('maker-first', 11, left),
            row('maker-second', 13, right),
          ],
          labels: async () => [visible + ' 240 g'],
        });
        try {
          expect(
            (await searchPrintedFixtureFoods(fixture, visible)).slice(0, 2),
          ).toMatchObject([
            { food: { code: 'maker-first' } },
            { food: { code: 'maker-second' } },
          ]);
          await fixture.run();
          const item = (await fixture.saved())?.meal.menuItems[0];
          expect(item).toMatchObject({
            name: visible,
            portion: 1,
            foodRef: { kind: 'official_db', code: 'maker-first' },
            nutritionSource: 'official_db',
            nutrientsPerServing: {
              energyKcal: 174,
              fiberG: left === null ? null : left / 50,
            },
            servingAmount: 200,
            servingUnit: 'g',
          });
          expect(item?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(item!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );

    test.each([false, true])(
      'a uniquely stronger maker remains selected, first=%s',
      async first => {
        const lowScore = [
          row('unknown-fiber', 11, null),
          row('different-fiber', 13, 230),
        ];
        const highScore = row('maker-verified', 9, 0);
        const fixture = await printedMeal(trigger, {
          reply: visible,
          extraProducts: first
            ? [highScore, ...lowScore]
            : [...lowScore, highScore],
          labels: async () => [visible + ' 240 g'],
        });
        try {
          await fixture.run();
          expect((await fixture.saved())?.meal.menuItems).toMatchObject([
            {
              name: visible,
              portion: 1,
              foodRef: { code: 'maker-verified' },
              nutrientsPerServing: { energyKcal: 174, fiberG: 0 },
              servingAmount: 200,
            },
          ]);
        } finally {
          fixture.close();
        }
      },
    );

    test.each([
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ] as const)(
      'the proved name uses its stable All tie, independent of printed size (%s, reverse %s)',
      async (measured, reverse) => {
        const alternatives = [
          row('unknown-fiber', 11, null),
          row('different-fiber', 13, 230),
        ];
        const fixture = await printedMeal(trigger, {
          reply: oldClaim,
          extraProducts: [
            ['wrong-yogurt', oldClaim, 12, 9600],
            ...(reverse ? alternatives.reverse() : alternatives),
          ],
          labels: async () => [measured ? visible + ' 240 g' : visible],
        });
        try {
          const expected = reverse ? 'different-fiber' : 'unknown-fiber';
          expect(
            (await searchPrintedFixtureFoods(fixture, visible))[0],
          ).toMatchObject({
            food: { code: expected },
          });
          await fixture.run();
          const items = (await fixture.saved())?.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: visible,
              portion: 1,
              foodRef: { kind: 'official_db', code: expected },
              nutritionSource: 'official_db',
              nutrientsPerServing: {
                energyKcal: 174,
                fiberG: reverse ? 4.6 : null,
              },
              servingAmount: 200,
              servingUnit: 'g',
            },
          ]);
          expect(items?.[0]?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(items![0]!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );

    test('a measured replacement still links the unique strongest candidate', async () => {
      const fixture = await printedMeal(trigger, {
        reply: oldClaim,
        extraProducts: [
          ['wrong-yogurt', oldClaim, 12, 9600],
          row('weak-root', 11, null),
          row('strongest-root', 9, 0),
          row('second-weak-root', 13, 230),
        ],
        labels: async () => [visible + ' 240 g'],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: visible,
            portion: 1,
            foodRef: { code: 'strongest-root' },
            servingAmount: 200,
            nutrientsPerServing: { energyKcal: 174, fiberG: 0 },
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test('competing printed package sizes do not change the strongest All row or measured serving', async () => {
      const fixture = await printedMeal(trigger, {
        reply: oldClaim,
        extraProducts: [
          ['wrong-yogurt', oldClaim, 12, 9600],
          ['weaker-240', visible + ' (240 g)', 13, 8700, 2, '240g', '200g'],
          ['stronger-960', visible, 9, 9200, 2, '960g', '200g'],
        ],
        labels: async () => [visible + ' 240 g', visible + ' 960 g'],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: visible,
            portion: 1,
            foodRef: { kind: 'official_db', code: 'stronger-960' },
            nutritionSource: 'official_db',
            servingAmount: 200,
            servingUnit: 'g',
            nutrientsPerServing: { energyKcal: 184 },
          },
        ]);
        expect(
          (await fixture.saved())?.meal.menuItems[0]?.enteredQuantity,
        ).toBeUndefined();
      } finally {
        fixture.close();
      }
    });
  },
);
