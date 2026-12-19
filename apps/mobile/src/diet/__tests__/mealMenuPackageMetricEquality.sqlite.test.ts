import { keywordNutritionScorer } from '../../nutritionReference/manualNutritionSimilarityScoring';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const title = '참유자 홍차음료';
const first = [
  'stable',
  title,
  3,
  5000,
  2,
  '100mL',
  '30mL',
  undefined,
  undefined,
  null,
  16,
] as const;
const second = (weight: string, name = title) =>
  [
    'measured',
    name,
    4,
    8000,
    2,
    weight,
    '30mL',
    undefined,
    undefined,
    0,
    16,
  ] as const;

const cases = [
  ['0.2 L', '200mL'],
  ['1.001 L', '1001mL'],
  ['1.001 kg', '1001g'],
  ['1001 mL', '1.001L'],
  ['1001 g', '1.001kg'],
  ['0001.00100 L', '1001.000mL'],
  ['0.0001 L', '0.100mL'],
  ['1.001 L', '1001.0001mL'],
  ['1.001 L', '1001.00000000000001mL'],
  ['1.001 kg', '1001mL'],
  ['1.001 L', '1001g'],
] as const;

describe.each(['registration', 'manual'] as const)(
  '%s metric package cues and the real All order',
  trigger => {
    test.each(cases)(
      'keeps the first tied All result with printed %s and catalog %s',
      async (printed, formal) => {
        const fixture = await printedMeal(trigger, {
          reply: title,
          extraProducts: [first, second(formal)],
          labels: async () => [title + ' ' + printed],
        });
        try {
          const offered = (
            await searchPrintedFixtureFoods(fixture, title)
          ).flatMap(row => (row.kind === 'public' ? [row.food] : []));
          expect(offered.map(row => [row.code, row.foodWeight])).toEqual([
            ['stable', '100mL'],
            ['measured', formal],
          ]);
          const rank = keywordNutritionScorer(title, offered);
          expect(rank(offered[0]!)).toEqual(rank(offered[1]!));
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: title,
              foodRef: {
                kind: 'official_db',
                code: offered[0]!.code,
              },
              portion: 1,
              servingAmount: 30,
              servingUnit: 'ml',
              nutrientsPerServing: {
                energyKcal: 15,
                fiberG: null,
              },
            },
          ]);
          expect(items[0]?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );

    test('two equivalent spellings on a complete current photo do not change the All order', async () => {
      const fixture = await printedMeal(trigger, {
        reply: title,
        extraProducts: [first, second('1001mL')],
        labels: async () => [title + ' 1.001 L', title + ' 1001 mL'],
      });
      try {
        const offered = await searchPrintedFixtureFoods(fixture, title);
        expect(offered[0]).toMatchObject({ food: { code: 'stable' } });
        await fixture.run();
        const items = (await fixture.saved())!.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: title,
            foodRef: { kind: 'official_db', code: 'stable' },
            portion: 1,
            servingAmount: 30,
            servingUnit: 'ml',
            nutrientsPerServing: { energyKcal: 15, fiberG: null },
          },
        ]);
        expect(items[0]?.enteredQuantity).toBeUndefined();
      } finally {
        fixture.close();
      }
    });

    test.each([
      ['1.001 L', '1001mL', true],
      ['1.001 kg', '1001g', true],
      ['1.001 L', '1001.00000000000001mL', false],
      ['1.001 kg', '1001mL', true],
    ] as const)(
      'catalog title %s vs package metadata %s retains its own size %j',
      async (suffix, formal, retained) => {
        const name = title + ' (' + suffix + ')';
        const fixture = await printedMeal(trigger, {
          reply: title,
          extraProducts: [second(formal, name)],
          labels: async () => [],
        });
        try {
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: retained ? name : title,
              foodRef: { kind: 'official_db', code: 'measured' },
              servingAmount: 30,
              servingUnit: 'ml',
              portion: 1,
              nutrientsPerServing: { energyKcal: 24, fiberG: 0 },
            },
          ]);
          expect(items[0]?.enteredQuantity).toBeUndefined();
        } finally {
          fixture.close();
        }
      },
    );
  },
);
