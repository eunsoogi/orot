import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const recognized = '검증두부';
const canonical = '다른회사 검증두부';
const publicRow = ['verifiable-catalog-name', canonical, 4, 12000] as const;

describe.each(['registration', 'manual'] as const)(
  '%s saved menu identity',
  trigger => {
    test.each([false, true])(
      'retains the canonical recorded name and does not reinterpret a legacy split: %s',
      async incompatibleSplit => {
        const previous = {
          ...manualMenuItem(canonical),
          nameSource: 'ai' as const,
          portion: 2,
          ...(incompatibleSplit ? { sharePeople: 1, shareTotal: 3 } : {}),
          enteredQuantity: { value: 76, unit: 'g' as const },
        };
        const fixture = await printedMeal(trigger, {
          reply: recognized,
          menu: [previous],
          extraProducts: [publicRow],
        });
        try {
          await fixture.run();
          const items = (await fixture.saved())?.meal.menuItems;
          expect(items).toHaveLength(1);
          if (incompatibleSplit) expect(items).toEqual([previous]);
          else
            expect(items?.[0]).toMatchObject({
              name: previous.name,
              nameSource: previous.nameSource,
              portion: 2.53,
              sharePeople: previous.sharePeople,
              shareTotal: previous.shareTotal,
              enteredQuantity: previous.enteredQuantity,
              servingAmount: 30,
              servingUnit: 'g',
              foodRef: { kind: 'official_db', code: publicRow[0] },
              nutrientsPerServing: { energyKcal: 36 },
            });
          expect(items?.[0]).not.toHaveProperty('catalogName');
          expect(fixture.photo.requests).toHaveLength(1);
        } finally {
          fixture.close();
        }
      },
    );

    test('does not guess between observed and canonical existing rows or overwrite a manual name', async () => {
      const ambiguous = {
        ...manualMenuItem(recognized),
        nameSource: 'ai' as const,
      };
      const person = manualMenuItem(canonical);
      const fixture = await printedMeal(trigger, {
        reply: recognized,
        menu: [ambiguous, person],
        extraProducts: [publicRow],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toEqual([
          ambiguous,
          person,
        ]);
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });

    test('keeps the literal maker visible when verified by the same complete owned photo', async () => {
      const fixture = await printedMeal(trigger, {
        reply: recognized + ' [상표=다른회사]',
        labels: async () => [canonical],
        extraProducts: [['unqualified', recognized, null, 6000], publicRow],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: canonical,
            foodRef: { kind: 'official_db', code: publicRow[0] },
            nutrientsPerServing: { energyKcal: 36 },
          },
        ]);
        expect((await fixture.saved())?.meal.menuItems[0]).not.toHaveProperty(
          'catalogName',
        );
      } finally {
        fixture.close();
      }
    });
  },
);
