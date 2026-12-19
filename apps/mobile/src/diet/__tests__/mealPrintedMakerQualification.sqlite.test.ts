import { keywordNutritionScorer } from '../../nutritionReference/manualNutritionSimilarityScoring';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const title = '검증두부';
const printedTitle = '푸른샘 검증두부';
const reply = title + ' [상표=푸른샘]';
const supported = ['verified-maker', title, 5, 9000, 2, '100g', '30g'] as const;
const unknown = [
  'old-title-without-maker',
  printedTitle,
  null,
  12000,
  2,
  '100g',
  '30g',
] as const;
const opposite = ['other-maker', title, 4, 9100, 2, '100g', '30g'] as const;
const mistakenLabel = [
  'other-maker-with-same-literal',
  printedTitle,
  4,
  9500,
  2,
  '100g',
  '30g',
] as const;
const weaker = [
  'maker-in-title',
  printedTitle,
  5,
  14000,
  2,
  '100g',
  '30g',
] as const;
const equal = ['maker-identical', title, 5, 9000, 2, '100g', '30g'] as const;
const tie = [
  'maker-different-energy',
  title,
  5,
  8900,
  2,
  '100g',
  '30g',
] as const;

describe.each(['registration', 'manual'] as const)(
  '%s: confirmed printed maker ranking',
  trigger => {
    test.each([
      [
        'unstructured row first',
        [unknown, opposite, supported],
        printedTitle,
        opposite[0],
      ],
      [
        'unstructured row last',
        [supported, opposite, unknown],
        printedTitle,
        supported[0],
      ],
      [
        'foreign maker shares the literal name',
        [mistakenLabel, supported],
        printedTitle,
        supported[0],
      ],
      [
        'observed package size',
        [unknown, opposite, supported],
        printedTitle + ' 100g',
        opposite[0],
      ],
      [
        'weaker proven spelling',
        [weaker, opposite, supported, unknown],
        printedTitle,
        opposite[0],
      ],
      [
        'equivalent top references in first order',
        [supported, equal, unknown],
        printedTitle,
        supported[0],
      ],
      [
        'equivalent top references in reverse order',
        [equal, supported, unknown],
        printedTitle,
        equal[0],
      ],
    ] as const)(
      'ranks the returned references without a separate maker or package tie rule: %s',
      async (scenario, extraProducts, label, expectedCode) => {
        const fixture = await printedMeal(trigger, {
          reply,
          labels: async () => [label],
          extraProducts,
        });
        try {
          if (scenario === 'observed package size') {
            const returned = (
              await searchPrintedFixtureFoods(fixture, title)
            ).flatMap(row => (row.kind === 'public' ? [row.food] : []));
            const tied = returned.filter(row => row.name === title);
            expect(tied.map(row => row.code)).toEqual([
              opposite[0],
              supported[0],
            ]);
            const rank = keywordNutritionScorer(title, returned);
            expect(rank(tied[0]!).score).toBeGreaterThan(0);
            expect(rank(tied[0]!).score).toBe(rank(tied[1]!).score);
          }
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: title,
              foodRef: { kind: 'official_db', code: expectedCode },
              portion: 1,
              servingAmount: 30,
              servingUnit: 'g',
              nutrientsPerServing: {
                energyKcal: expectedCode === opposite[0] ? 27.3 : 27,
              },
            },
          ]);
          expect(items[0]?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
          expect(fixture.photo.requests).toHaveLength(1);
          expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
        } finally {
          fixture.close();
        }
      },
    );

    test.each([
      [
        'nutritionally different winners',
        [supported, tie, unknown],
        printedTitle,
      ],
      [
        'wrong maker on the package',
        [supported, opposite, unknown],
        '다른회사 검증두부',
      ],
      [
        'wrong package weight',
        [supported, opposite, unknown],
        printedTitle + ' 200g',
      ],
    ] as const)(
      'inconclusive printed evidence does not veto the original All result: %s',
      async (_, extraProducts, label) => {
        const fixture = await printedMeal(trigger, {
          reply,
          labels: async () => [label],
          extraProducts,
        });
        try {
          await fixture.run();
          expect((await fixture.saved())!.meal.menuItems).toMatchObject([
            {
              name: title,
              foodRef: { kind: 'official_db', code: supported[0] },
              servingAmount: 30,
              servingUnit: 'g',
              portion: 1,
              nutrientsPerServing: { energyKcal: 27 },
            },
          ]);
        } finally {
          fixture.close();
        }
      },
    );
  },
);
