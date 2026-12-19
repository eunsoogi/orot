import { keywordNutritionScorer } from '../../nutritionReference/manualNutritionSimilarityScoring';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const milk = '빙그레 바나나맛우유';
const triggers = ['manual', 'registration'] as const;

describe.each(triggers)('%s multi-maker reference selection', trigger => {
  test('unobserved weights do not veto the first equal All candidate', async () => {
    const name = '합성 검증두부';
    const run = await printedMeal(trigger, {
      reply: name,
      extraProducts: [
        ['weight-100', name, 3, 7500, 2, '100g', '30g'],
        ['weight-200', name, 4, 9000, 2, '200g', '30g'],
      ],
      labels: async () => [name],
    });
    try {
      expect((await searchPrintedFixtureFoods(run, name))[0]).toMatchObject({
        food: { code: 'weight-100', foodWeight: '100g' },
      });
      await run.run();
      const items = (await run.saved())!.meal.menuItems;
      expect(items).toMatchObject([
        {
          name,
          foodRef: { kind: 'official_db', code: 'weight-100' },
          nutrientsPerServing: { energyKcal: 22.5 },
          servingAmount: 30,
          servingUnit: 'g',
          portion: 1,
        },
      ]);
      expect(items[0]?.enteredQuantity).toBeUndefined();
    } finally {
      run.close();
    }
  });

  test.each([
    [' 100g', 'split'],
    [' (100g)', 'split'],
    [' （100g）', 'split'],
    [' 100g', 'stored'],
    [' (100g)', 'stored'],
    [' （100g）', 'mixed'],
  ] as const)(
    'literal printed weight does not veto the strongest row or become a serving: %s (%s)',
    async (amount, shape) => {
      const title = shape === 'split' ? milk : milk + ' 100g';
      const run = await printedMeal(trigger, {
        reply: milk,
        extraProducts: [
          ['sized-factory', title, 11, 13000, 2, '100g', '30g'],
          [
            'sized-retail',
            shape === 'stored' ? title : milk,
            9,
            7200,
            2,
            '200g',
            '30g',
          ],
        ],
        labels: async () => [milk + amount],
      });
      try {
        await run.run();
        const items = (await run.saved())!.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: milk,
            foodRef: { kind: 'official_db', code: 'sized-retail' },
            portion: 1,
            servingAmount: 30,
            servingUnit: 'g',
            nutrientsPerServing: { energyKcal: 21.6 },
          },
        ]);
        expect(items[0]?.enteredQuantity).toBeUndefined();
        expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
      } finally {
        run.close();
      }
    },
  );

  test.each([
    'unmatched size',
    'one-photo conflict',
    'two-photo conflict',
  ] as const)(
    'unresolved measured evidence does not veto the strongest row or supply a quantity: %s',
    async mode => {
      const measures =
        mode === 'unmatched size' ? ['150g'] : ['100g', '(200g)'];
      const split = mode === 'two-photo conflict';
      const run = await printedMeal(trigger, {
        reply: milk,
        extraProducts: [
          ['small-milk', milk, 11, 13000, 2, '100g', '30g'],
          ['large-milk', milk, 9, 7200, 2, '200g', '30g'],
        ],
        photos: split ? 2 : 1,
        groups: async ids =>
          ids.map((photoId, index) => ({
            photoId,
            complete: true,
            lines: (split ? [measures[index]!] : measures).map(
              amount => milk + ' ' + amount,
            ),
          })),
      });
      try {
        await run.run();
        const items = (await run.saved())!.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: milk,
            foodRef: { kind: 'official_db', code: 'large-milk' },
            portion: 1,
            servingAmount: 30,
            servingUnit: 'g',
            nutrientsPerServing: { energyKcal: 21.6 },
          },
        ]);
        expect(items[0]?.enteredQuantity).toBeUndefined();
      } finally {
        run.close();
      }
    },
  );
});

describe.each(['registration', 'manual'] as const)(
  '%s explicit package evidence for equal official ranks',
  trigger => {
    test('the matching package weight never outranks a stronger real row', async () => {
      const named = '빙그레 바나나맛우유';
      const f = await printedMeal(trigger, {
        reply: named,
        extraProducts: [
          [
            'weaker-but-printed-weight',
            named,
            11,
            13000,
            2,
            '100mL',
            '30mL',
            undefined,
            8,
            null,
            16,
          ],
          [
            'stronger-with-other-weight',
            named,
            9,
            7200,
            2,
            '200mL',
            '30mL',
            undefined,
            8,
            0,
            16,
          ],
        ],
        labels: async () => [named + ' 100 mL'],
      });
      try {
        const offered = (await searchPrintedFixtureFoods(f, named)).flatMap(
          row => (row.kind === 'public' ? [row.food] : []),
        );
        expect(offered.map(row => row.code)).toEqual([
          'weaker-but-printed-weight',
          'stronger-with-other-weight',
        ]);
        const score = keywordNutritionScorer(named, offered);
        expect(score(offered[1]!).score).toBeGreaterThan(
          score(offered[0]!).score,
        );
        await f.run();
        const items = (await f.saved())!.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: named,
            foodRef: {
              kind: 'official_db',
              code: 'stronger-with-other-weight',
            },
            servingAmount: 30,
            servingUnit: 'ml',
            portion: 1,
            nutrientsPerServing: { energyKcal: 21.6, fiberG: 0 },
          },
        ]);
        expect(items[0]?.enteredQuantity).toBeUndefined();
      } finally {
        f.close();
      }
    });
  },
);
