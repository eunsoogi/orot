import { keywordNutritionScorer } from '../../nutritionReference/manualNutritionSimilarityScoring';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const title = '참유자 홍차음료';
const first = [
  'first-same-title',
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
const second = [
  'second-same-title',
  title,
  4,
  8000,
  2,
  '200mL',
  '30mL',
  undefined,
  undefined,
  0,
  16,
] as const;
const exactPhoto = title + ' 200 mL';

describe.each(['registration', 'manual'] as const)(
  '%s All order for genuinely equal official ranks',
  trigger => {
    test.each([
      [
        'complete current label',
        [exactPhoto],
        true,
        true,
        second[4],
        second[5],
        second[6],
      ],
      [
        'equivalent repeated label',
        [exactPhoto, title + ' 0.2 L'],
        true,
        true,
        second[4],
        second[5],
        second[6],
      ],
      [
        'incomplete',
        [exactPhoto],
        false,
        true,
        second[4],
        second[5],
        second[6],
      ],
      ['foreign', [exactPhoto], true, false, second[4], second[5], second[6]],
      [
        'conflicting amounts',
        [exactPhoto, title + ' 100mL'],
        true,
        true,
        second[4],
        second[5],
        second[6],
      ],
      [
        'different variant',
        [title + ' 제로 200mL'],
        true,
        true,
        second[4],
        second[5],
        second[6],
      ],
      [
        'serving is not package capacity',
        [exactPhoto],
        true,
        true,
        second[4],
        null,
        '200mL',
      ],
      [
        'same digits, different dimension',
        [exactPhoto],
        true,
        true,
        second[4],
        '200g',
        second[6],
      ],
    ] as const)(
      'keeps the first actual All result regardless of package cues: %s',
      async (_label, lines, complete, current, kind, weight, serving) => {
        const f = await printedMeal(trigger, {
          reply: title,
          extraProducts: [
            first,
            [
              second[0],
              second[1],
              second[2],
              second[3],
              kind,
              weight,
              serving,
              undefined,
              undefined,
              second[9],
              second[10],
            ],
          ],
          groups: async ids => [
            { photoId: current ? ids[0]! : 'foreign-photo', complete, lines },
          ],
        });
        try {
          const offered = (await searchPrintedFixtureFoods(f, title)).flatMap(
            row => (row.kind === 'public' ? [row.food] : []),
          );
          expect(offered.map(row => row.code)).toEqual([first[0], second[0]]);
          const score = keywordNutritionScorer(title, offered);
          expect(score(offered[0]!).score).toBeGreaterThan(0);
          expect(score(offered[0]!).score).toBe(score(offered[1]!).score);
          await f.run();
          const items = (await f.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: title,
              foodRef: { kind: 'official_db', code: offered[0]!.code },
              servingAmount: 30,
              servingUnit: 'ml',
              portion: 1,
              nutrientsPerServing: {
                energyKcal: 15,
                fiberG: null,
              },
            },
          ]);
          expect(items[0]?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
        } finally {
          f.close();
        }
      },
    );
  },
);
