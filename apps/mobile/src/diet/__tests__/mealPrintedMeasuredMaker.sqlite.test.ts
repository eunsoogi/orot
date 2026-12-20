import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';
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
const knownLarge = {
  code: 'sterile-vita-200ml',
  serving: 160,
  unit: 'ml',
  kcal: 96,
};
const knownGrams = {
  code: 'sterile-vita-100g',
  serving: 70,
  unit: 'g',
  kcal: 56,
};

describe.each(['manual', 'registration'] as const)(
  '%s measured retail siblings',
  trigger => {
    test.each([
      [
        'confirmed maker + normalized 100 mL typography',
        [label('１００㎖')],
        catalog,
        knownMl,
      ],
      ['confirmed maker + 200 mL', [label('200 mL')], catalog, knownLarge],
      [
        'confirmed maker + same digits in grams',
        [label('100g')],
        catalog,
        knownGrams,
      ],
      [
        'already supported bare measured label',
        [name + ' 100mL'],
        catalog,
        knownMl,
      ],
      [
        'one matching measured label plus unrelated text',
        ['분리 배출', label('100mL')],
        catalog,
        knownMl,
      ],
      ['no size printed', [label('').trim()], catalog, null],
      [
        'two possible physical packages',
        [label('100mL'), label('200mL')],
        catalog,
        null,
      ],
      [
        'same digits do not imply same unit',
        [label('100g')],
        catalog.slice(0, 2),
        null,
      ],
      [
        'conflicting raw nutrition for the same exact package',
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
        null,
      ],
    ] as const)('%s', async (_title, labels, extraProducts, expected) => {
      const run = await printedMeal(trigger, {
        reply: name,
        labels: async () => labels,
        extraProducts,
      });
      try {
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1)!;
        expect(item).toMatchObject({
          portion: 1,
          foodRef: expected
            ? {
                kind: 'official_db',
                code: expected.code,
                dataVersion: 'kr-food-2099-01-01',
              }
            : null,
          nutritionSource: expected ? 'official_db' : null,
          servingAmount: expected?.serving ?? null,
          servingUnit: expected?.unit ?? null,
          nutrientsPerServing: { energyKcal: expected?.kcal ?? null },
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
          foodRef: null,
          nutrientsPerServing: { energyKcal: null },
        });
        expect(item.enteredQuantity).toBeUndefined();
        expect(mealFoodPortionLabel(item)).toBe('1인분');
      } finally {
        run.close();
      }
    });
  },
);
