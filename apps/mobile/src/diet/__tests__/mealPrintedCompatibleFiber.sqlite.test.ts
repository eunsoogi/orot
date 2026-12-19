import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const title = '빙그레 바나나맛 우유';
const compact = '빙그레 바나나맛우유';
const row = (
  code: string,
  maker: number,
  fiber: number | null,
  kcal = 8700,
  weight = '240mL',
) =>
  [
    code,
    title,
    maker,
    kcal,
    2,
    weight,
    '200mL',
    undefined,
    8,
    fiber,
    16,
  ] as const;

describe.each(['registration', 'manual'] as const)(
  '%s: nutrition for the same verified packaged dairy',
  trigger => {
    test.each([
      [
        'complete same product',
        [compact + ' 240 mL'],
        null,
        8700,
        '240mL',
        true,
      ],
      [
        'split maker and product',
        ['빙그레', '바나나맛 우유 240 mL'],
        null,
        8700,
        '240mL',
        false,
      ],
      ['known zero versus known positive', [title], 0, 8700, '240mL', false],
      ['different energy', [title], null, 9000, '240mL', false],
      ['unresolved physical size', [title], null, 8700, '250mL', false],
      [
        'observed size excludes other pack',
        [title + ' 240 mL'],
        null,
        8700,
        '250mL',
        true,
      ],
    ] as const)(
      'keeps the actual selected food and serving with %s',
      async (_scenario, lines, secondFiber, lastEnergy, lastWeight, linked) => {
        const rows = [
          row('first-unknown', 11, null),
          row('second', 13, secondFiber),
          row('third-positive', 11, 230, lastEnergy, lastWeight),
        ];
        for (const extraProducts of [rows, [...rows].reverse()]) {
          const fixture = await printedMeal(trigger, {
            reply: compact,
            extraProducts,
            labels: async () => lines,
          });
          try {
            // Both spellings use the real read-only index and expose all three
            // references. Auto-attachment is a separate authority decision.
            const reference = await fixture.openReference();
            for (const query of [compact, title]) {
              const found = (await reference.search(query)).filter(
                food => food.name === title,
              );
              expect(found.map(food => food.code).sort()).toEqual(
                rows.map(([code]) => code).sort(),
              );
            }
            await fixture.run();
            const item = (await fixture.saved())?.meal.menuItems[0];
            expect(item).toMatchObject({
              foodRef: linked
                ? { kind: 'official_db', code: 'first-unknown' }
                : null,
              nutritionSource: linked ? 'official_db' : null,
              nutrientsPerServing: {
                energyKcal: linked ? 174 : null,
                fiberG: null,
              },
              ...(linked
                ? { name: title, servingAmount: 200, servingUnit: 'ml' }
                : {}),
              portion: 1,
            });
            expect(item?.enteredQuantity).toBeUndefined();
            expect(mealFoodPortionLabel(item!)).toBe('1인분');
            expect(fixture.photo.requests).toHaveLength(1);
          } finally {
            fixture.close();
          }
        }
      },
    );
  },
);
