import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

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
      ['missing vs positive', null, 230, true, null],
      ['positive vs missing', 230, null, true, 4.6],
      ['missing vs measured zero', null, 0, true, null],
      ['measured zero vs missing', 0, null, true, 0],
      ['measured zero vs positive', 0, 230, false, null],
      ['equivalent nutrition', null, null, true, null],
    ] as const)(
      'requires compatible complete-source facts for a tied verified printed package (%s)',
      async (_label, left, right, comparable, outputFiber) => {
        const fixture = await printedMeal(trigger, {
          reply: visible,
          extraProducts: [
            row('maker-first', 11, left),
            row('maker-second', 13, right),
          ],
          labels: async () => [visible + ' 240 g'],
        });
        try {
          await fixture.run();
          const item = (await fixture.saved())?.meal.menuItems[0];
          expect(item).toMatchObject({
            name: visible,
            portion: 1,
            foodRef: comparable ? { code: 'maker-first' } : null,
            nutritionSource: comparable ? 'official_db' : null,
            nutrientsPerServing: {
              energyKcal: comparable ? 174 : null,
              fiberG: outputFiber,
            },
            ...(comparable ? { servingAmount: 200, servingUnit: 'g' } : {}),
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
      'verified replacement keeps the printed name but not an ambiguous code (size %s, reverse %s)',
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
          await fixture.run();
          const items = (await fixture.saved())?.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: visible,
              portion: 1,
              foodRef: null,
              nutritionSource: null,
              nutrientsPerServing: { energyKcal: null, fiberG: null },
            },
          ]);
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

    test('a proved title with competing measured packages stays unlinked', async () => {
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
            foodRef: null,
            nutritionSource: null,
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test.each([
      ['literal exact title', visible + ' 240g', null, 'literal-package'],
      [
        'literal title conflicting with metadata',
        visible + ' 240g',
        '200g',
        null,
      ],
      ['bare title with only matching serving', visible, null, null],
    ] as const)(
      'keeps title and physical proof independent (%s)',
      async (_case, title, weight, code) => {
        const fixture = await printedMeal(trigger, {
          reply: oldClaim,
          extraProducts: [
            ['wrong-yogurt', oldClaim, 12, 9600],
            [
              'literal-package',
              title,
              13,
              8700,
              2,
              weight,
              title === visible ? '240g' : '200g',
            ],
          ],
          labels: async () => [visible + ' 240 g'],
        });
        try {
          await fixture.run();
          const item = (await fixture.saved())?.meal.menuItems[0];
          expect(item).toMatchObject({
            portion: 1,
            foodRef: code ? { code } : null,
            nutritionSource: code ? 'official_db' : null,
            nutrientsPerServing: {
              energyKcal: code ? 174 : null,
            },
          });
          if (code) {
            expect(item?.name).toBe(visible);
            expect(item?.servingAmount).toBe(200);
          }
          expect(item?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(item!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );
  },
);
