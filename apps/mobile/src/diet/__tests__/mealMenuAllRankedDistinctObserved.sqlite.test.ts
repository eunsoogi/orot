import { searchMealFoods } from '../mealFoodSearch';
import { manualMenuItem } from '../mealEdits';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const baseName = '검증탄산콜라';
const variant = '검증탄산콜라 제로';
const zero = [
  'zero-reference',
  variant,
  3,
  0,
  2,
  '200mL',
  '200mL',
  undefined,
  15,
  null,
  16,
] as const;
const reference = {
  kind: 'official_db',
  code: zero[0],
  dataVersion: 'kr-food-2099-01-01',
} as const;

describe.each(['registration', 'manual'] as const)(
  '%s independently observed menu names',
  trigger => {
    test.each([
      [baseName, variant],
      [variant, baseName],
    ] as const)(
      'keeps independently observed %s and %s even when All returns the same row',
      async (first, second) => {
        const names = [first, second];
        const reply = names.join('\n');
        expect(parseMealMenuRecognitionReply(reply)).toMatchObject({ names });
        const fixture = await printedMeal(trigger, {
          reply,
          extraProducts: [zero],
        });
        try {
          for (const name of names) {
            await expect(
              searchMealFoods(
                {
                  listCustomFoods: async () => [],
                  openReference: fixture.openReference,
                },
                name,
                'all',
              ),
            ).resolves.toMatchObject([
              { kind: 'public', food: { code: zero[0] } },
            ]);
          }
          await fixture.run();
          const firstSaved = (await fixture.saved())?.meal.menuItems;
          expect(firstSaved).toMatchObject(
            names.map(name => ({
              name,
              foodRef: reference,
              servingAmount: 200,
              servingUnit: 'ml',
              portion: 1,
              nutrientsPerServing: { energyKcal: 0, fiberG: null },
            })),
          );
          for (const item of firstSaved ?? []) {
            expect(item).not.toHaveProperty('enteredQuantity');
            expect(item).not.toHaveProperty('catalogName');
          }
          expect(fixture.photo.requests).toHaveLength(1);
          await fixture.run();
          expect((await fixture.saved())?.meal.menuItems).toEqual(firstSaved);
          expect(fixture.photo.requests).toHaveLength(2);
        } finally {
          fixture.close();
        }
      },
    );

    test('a separate observed factual variant is not swallowed by an exact manual row', async () => {
      const manual = {
        ...manualMenuItem(variant),
        portion: 0.5,
        enteredQuantity: { value: 76, unit: 'ml' as const },
      };
      const fixture = await printedMeal(trigger, {
        reply: baseName,
        menu: [manual],
        extraProducts: [zero],
      });
      try {
        await fixture.run();
        const saved = (await fixture.saved())?.meal.menuItems;
        expect(saved).toHaveLength(2);
        expect(saved?.[0]).toEqual(manual);
        expect(saved?.[1]).toMatchObject({
          name: baseName,
          foodRef: reference,
          servingAmount: 200,
          nutrientsPerServing: { energyKcal: 0 },
        });
        expect(saved?.[1]).not.toHaveProperty('enteredQuantity');
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });

    test('known equivalent typography remains one item, not two quantities', async () => {
      const first = '별빛 탄산250 A.C.E';
      const second = '별빛탄산250ACE';
      const fixture = await printedMeal(trigger, {
        reply: [first, second].join('\n'),
        extraProducts: [
          [
            'typographic-source',
            first,
            3,
            8800,
            2,
            '250mL',
            '200mL',
            undefined,
            15,
            null,
            16,
          ],
        ],
      });
      try {
        expect(
          parseMealMenuRecognitionReply([first, second].join('\n')),
        ).toMatchObject({
          names: [first, second],
        });
        for (const query of [first, second]) {
          const [result] = await searchMealFoods(
            {
              listCustomFoods: async () => [],
              openReference: fixture.openReference,
            },
            query,
            'all',
          );
          expect(result?.food).toMatchObject({ code: 'typographic-source' });
        }
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: first,
            foodRef: { code: 'typographic-source' },
            servingAmount: 200,
          },
        ]);
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });
  },
);
