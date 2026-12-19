import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const title = '검증두부';
const printedTitle = '푸른샘 검증두부';
const supported = ['maker', title, 5, 9000, 2, '100g', '30g'] as const;
const unknown = [
  'unknown-maker',
  printedTitle,
  null,
  12000,
  2,
  '100g',
  '30g',
] as const;
const literalForeign = [
  'foreign-literal',
  printedTitle,
  4,
  9250,
  2,
  '100g',
  '30g',
] as const;
const corporateTitle = '주식회사푸른샘 검증두부';
const corporateForeign = [
  'foreign-corporate',
  corporateTitle,
  4,
  9250,
  2,
  '100g',
  '30g',
] as const;
const corporateKnown = [
  'known-corporate',
  corporateTitle,
  5,
  9000,
  2,
  '100g',
  '30g',
] as const;

describe.each(['registration', 'manual'] as const)(
  '%s: actual All results under legal or contradictory maker metadata',
  trigger => {
    test.each([
      [
        'foreign singleton',
        '푸른샘',
        printedTitle,
        [literalForeign],
        literalForeign[0],
        27.75,
      ],
      [
        'measured foreign singleton',
        '푸른샘',
        printedTitle + ' 100g',
        [literalForeign],
        literalForeign[0],
        27.75,
      ],
      [
        'foreign plus missing maker',
        '푸른샘',
        printedTitle,
        [literalForeign, unknown],
        unknown[0],
        36,
      ],
      [
        'literal legacy maker unknown only',
        '푸른샘',
        printedTitle,
        [unknown],
        unknown[0],
        36,
      ],
      [
        'foreign corporate singleton',
        '주식회사푸른샘',
        corporateTitle,
        [corporateForeign],
        corporateForeign[0],
        27.75,
      ],
      [
        'measured foreign corporate singleton',
        '주식회사푸른샘',
        corporateTitle + ' 100g',
        [corporateForeign],
        corporateForeign[0],
        27.75,
      ],
      [
        'normalized maker with literal rival',
        '주식회사푸른샘',
        corporateTitle,
        [corporateForeign, corporateKnown],
        corporateKnown[0],
        27,
      ],
      [
        'measured normalized maker with literal rival',
        '주식회사푸른샘',
        corporateTitle + ' 100g',
        [corporateForeign, corporateKnown],
        corporateKnown[0],
        27,
      ],
      [
        'legal tag and short label',
        '주식회사푸른샘',
        printedTitle,
        [literalForeign, supported],
        supported[0],
        27,
      ],
      [
        'measured legal tag and short label',
        '주식회사푸른샘',
        printedTitle + ' 100g',
        [literalForeign, supported],
        supported[0],
        27,
      ],
    ] as const)(
      '%s',
      async (_, maker, label, extraProducts, code, energyKcal) => {
        const fixture = await printedMeal(trigger, {
          reply: title + ' [상표=' + maker + ']',
          labels: async () => [label],
          extraProducts,
        });
        try {
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: extraProducts.find(row => row[0] === code)?.[1],
              foodRef: { kind: 'official_db', code },
              portion: 1,
              servingAmount: 30,
              servingUnit: 'g',
              nutrientsPerServing: { energyKcal },
            },
          ]);
          expect(items[0]?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );
  },
);
