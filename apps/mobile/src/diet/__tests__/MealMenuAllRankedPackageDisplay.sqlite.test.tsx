import { render } from '@testing-library/react-native';
import { MealCardMenuPills } from '../MealCardMenuPills';
import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const recognized = '빙그레 바나나맛우유';
describe.each(['registration', 'manual'] as const)(
  '%s selected package display',
  trigger => {
    test.each([
      ['plain conflicting weight', '100g', '200g', false, true],
      [
        'wide parenthetical conflicting weight',
        '（100g）',
        '200 g',
        false,
        true,
      ],
      ['observed variant with conflicting weight', '100g', '200g', true, true],
      ['equivalent trusted weight units', '100g', '0.1kg', false, false],
      ['net weight and volume can coexist', '100g', '200mL', false, false],
    ] as const)(
      'keeps the same real row, portion and honest label: %s',
      async (_description, suffix, weight, hasVariant, omitAmount) => {
        const label = hasVariant ? recognized + ' 제로' : recognized;
        const packageName = label + ' ' + suffix;
        const f = await printedMeal(trigger, {
          reply: label,
          labels: async () => [label + ' (100g)'],
          extraProducts: [
            ['same-factory', packageName, 11, 13000, 2, '100g', '30g'],
            ['selected-retail', packageName, 9, 7200, 2, weight, '30g'],
          ],
        });
        try {
          await f.run();
          const items = (await f.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: omitAmount ? label : packageName,
              foodRef: { code: 'selected-retail', kind: 'official_db' },
              servingAmount: 30,
              servingUnit: 'g',
              portion: 1,
              nutrientsPerServing: { energyKcal: 21.6 },
            },
          ]);
          expect(items[0]).not.toHaveProperty('enteredQuantity');
          const card = await render(<MealCardMenuPills items={items} />);
          try {
            expect(
              card.getByText((omitAmount ? label : packageName) + ' 1인분'),
            ).toBeVisible();
            if (omitAmount)
              expect(card.queryByText(packageName + ' 1인분')).toBeNull();
          } finally {
            await card.unmount();
          }
        } finally {
          f.close();
        }
      },
    );

    test('the highest-ranked incompatible serving cannot replace a recorded amount or a manual item', async () => {
      const preferred = {
        ...manualMenuItem(recognized),
        nameSource: 'ai' as const,
        portion: 0.75,
        enteredQuantity: { value: 76, unit: 'ml' as const },
      };
      const manual = {
        ...manualMenuItem('직접 확인한 합성 음료'),
        enteredQuantity: { value: 115, unit: 'ml' as const },
      };
      const name = recognized + ' 100g';
      const f = await printedMeal(trigger, {
        reply: recognized,
        labels: async () => [recognized + ' (100g)'],
        extraProducts: [
          ['same-factory', name, 11, 13000, 2, '100g', '30g'],
          ['selected-retail', name, 9, 7200, 2, '200g', '30g'],
        ],
        menu: [preferred, manual],
      });
      try {
        await f.run();
        const items = (await f.saved())!.meal.menuItems;
        expect(items[1]).toEqual(manual);
        expect(items[0]).toEqual(preferred);
        expect(items[0]?.nutrientsPerServing?.energyKcal).toBeNull();
        expect(items).toHaveLength(2);
        const card = await render(<MealCardMenuPills items={items} />);
        try {
          expect(card.getByText(recognized + ' 76 mL')).toBeVisible();
        } finally {
          await card.unmount();
        }
      } finally {
        f.close();
      }
    });
  },
);
