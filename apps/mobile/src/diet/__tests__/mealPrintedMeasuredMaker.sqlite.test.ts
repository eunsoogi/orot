import '../testSupport/mockMealPhotoNative';
import { keywordNutritionScorer } from '../../nutritionReference/manualNutritionSimilarityScoring';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';
import { mealFoodPortionLabel } from '../mealFoodDisplay';

const name = '비타500A.C.E';
const catalog = [
  [
    'sterile-vita-100ml',
    name,
    17,
    5000,
    2,
    '100mL',
    '80mL',
    undefined,
    15,
    null,
    16,
  ],
  [
    'sterile-vita-200ml',
    name,
    17,
    6000,
    2,
    '200mL',
    '160mL',
    undefined,
    15,
    null,
    16,
  ],
  [
    'sterile-vita-100g',
    name,
    17,
    8000,
    2,
    '100g',
    '70g',
    undefined,
    15,
    null,
    2,
  ],
] as const;
const label = (measure: string) => `광동제약 비타500A.C.E ${measure}`;

const knownMl = {
  code: 'sterile-vita-100ml',
  serving: 80,
  unit: 'ml',
  kcal: 40,
};

describe.each(['manual', 'registration'] as const)(
  '%s measured retail siblings',
  trigger => {
    test.each([
      [
        'confirmed maker + normalized 100 mL typography',
        [label('１００㎖')],
        catalog,
      ],
      ['confirmed maker + 200 mL', [label('200 mL')], catalog],
      [
        'confirmed maker and grams do not override All order',
        [label('100g')],
        catalog,
      ],
      ['already supported bare measured label', [name + ' 100mL'], catalog],
      [
        'one matching measured label plus unrelated text',
        ['분리 배출', label('100mL')],
        catalog,
      ],
      [
        'no size printed uses the first true All tie',
        [label('').trim()],
        catalog,
      ],
      [
        'two possible physical packages leave All tie order unchanged',
        [label('100mL'), label('200mL')],
        catalog,
      ],
      [
        'a gram cue does not remove tied volume candidates',
        [label('100g')],
        catalog.slice(0, 2),
      ],
      [
        'two matching package weights preserve stable order and missing fiber',
        [label('100mL')],
        [
          ...catalog,
          [
            'other-100ml-fiber',
            name,
            17,
            5000,
            2,
            '100mL',
            '80mL',
            undefined,
            15,
            0,
            16,
          ],
        ],
      ],
    ] as const)('%s', async (_title, labels, extraProducts) => {
      const run = await printedMeal(trigger, {
        reply: name,
        labels: async () => labels,
        extraProducts,
      });
      try {
        const offered = (await searchPrintedFixtureFoods(run, name)).flatMap(
          row => (row.kind === 'public' ? [row.food] : []),
        );
        expect(offered[0]?.code).toBe(knownMl.code);
        const rank = keywordNutritionScorer(name, offered);
        const first = rank(offered[0]!).score;
        expect(first).toBeGreaterThan(0);
        expect(offered.map(row => rank(row).score)).toEqual(
          offered.map(() => first),
        );
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1)!;
        expect(item).toMatchObject({
          portion: 1,
          name,
          foodRef: {
            kind: 'official_db',
            code: knownMl.code,
            dataVersion: 'kr-food-2099-01-01',
          },
          nutritionSource: 'official_db',
          servingAmount: knownMl.serving,
          servingUnit: knownMl.unit,
          nutrientsPerServing: { energyKcal: knownMl.kcal, fiberG: null },
        });
        expect(item.enteredQuantity).toBeUndefined();
        expect(mealFoodPortionLabel(item)).toBe('1인분');
      } finally {
        run.close();
      }
    });

    test.each([
      ['retained by incomplete input', 1, false],
      ['multiple admitted packages', 2, true],
    ] as const)('%s', async (_case, photos, complete) => {
      const run = await printedMeal(trigger, {
        reply: name,
        photos,
        extraProducts: catalog,
        groups: async ids =>
          ids.map((photoId, i) => ({
            photoId,
            complete,
            lines: [label(i === 0 ? '100mL' : '200mL')],
          })),
      });
      try {
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1)!;
        expect(item).toMatchObject({
          portion: 1,
          name,
          foodRef: { kind: 'official_db', code: knownMl.code },
          servingAmount: knownMl.serving,
          servingUnit: 'ml',
          nutrientsPerServing: { energyKcal: knownMl.kcal, fiberG: null },
        });
        expect(item.enteredQuantity).toBeUndefined();
        expect(mealFoodPortionLabel(item)).toBe('1인분');
      } finally {
        run.close();
      }
    });
  },
);
