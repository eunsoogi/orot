import { emptyMealNutrients } from '@orot/domain';
import { createCustomFood, listCustomFoods } from '@orot/storage';
import { highestRankedMealFood, searchMealFoods } from '../mealFoodSearch';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const generic = [
  'generic-coffee',
  '액상커피',
  null,
  1800,
  2,
  '180mL',
  '180mL',
  14,
  15,
  null,
  16,
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s shares the empty-search catalog alias',
  trigger => {
    test.each(['아이스커피', '아이스 커피', 'iced coffee', '냉커피'])(
      'the actual liquid reference is available from All for %s',
      async reply => {
        const fixture = await printedMeal(trigger, {
          reply,
          extraProducts: [generic],
        });
        try {
          expect(
            (await searchPrintedFixtureFoods(fixture, reply))[0],
          ).toMatchObject({
            kind: 'public',
            food: { code: 'generic-coffee' },
          });
          await fixture.run();
          expect((await fixture.saved())?.meal.menuItems[0]).toMatchObject({
            name: reply,
            foodRef: { kind: 'official_db', code: 'generic-coffee' },
          });
        } finally {
          fixture.close();
        }
      },
    );

    test('the same alias can select an owned personal source', async () => {
      const reply = '아이스커피';
      const fixture = await printedMeal(trigger, { reply });
      try {
        await createCustomFood(fixture.database, {
          id: 'personal-liquid-coffee',
          name: generic[1],
          servingAmount: 150,
          servingUnit: 'ml',
          servingLabel: '150 mL',
          source: 'user_custom',
          nutrients: { ...emptyMealNutrients(), energyKcal: 11 },
          estimatedBy: null,
          createdAt: '2099-01-01T00:00:00.000Z',
          updatedAt: '2099-01-01T00:00:00.000Z',
          lastUsedAt: null,
        });
        expect(
          (
            await searchMealFoods(
              {
                listCustomFoods: () => listCustomFoods(fixture.database),
                openReference: fixture.openReference,
              },
              reply,
              'all',
            )
          )[0],
        ).toMatchObject({
          kind: 'custom',
          food: { id: 'personal-liquid-coffee' },
        });
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems[0]).toMatchObject({
          name: reply,
          foodRef: { kind: 'custom_food', id: 'personal-liquid-coffee' },
        });
      } finally {
        fixture.close();
      }
    });

    test('a direct literal result still leads in both paths', async () => {
      const reply = '아이스 커피';
      const fixture = await printedMeal(trigger, {
        reply,
        extraProducts: [
          generic,
          [
            'direct-coffee',
            reply,
            null,
            2500,
            2,
            '200mL',
            '200mL',
            14,
            15,
            null,
            16,
          ],
        ],
      });
      try {
        expect(
          (await searchPrintedFixtureFoods(fixture, reply))[0],
        ).toMatchObject({
          kind: 'public',
          food: { code: 'direct-coffee' },
        });
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems[0]).toMatchObject({
          foodRef: { kind: 'official_db', code: 'direct-coffee' },
        });
      } finally {
        fixture.close();
      }
    });
  },
);

test('an alias search retired during SQLite does not consult the old local snapshot', async () => {
  const query = '아이스커피';
  const alias = generic[1];
  const fixture = await printedMeal('manual', {
    reply: query,
    extraProducts: [generic],
  });
  try {
    const reference = await fixture.openReference();
    const localReads: string[] = [];
    let owned = true;
    const result = await highestRankedMealFood(
      async () => ({
        ...reference,
        search(field, options) {
          if (field === alias) owned = false;
          return reference.search(field, options);
        },
      }),
      query,
      field => {
        localReads.push(field);
        return [];
      },
      { current: () => owned },
    );
    expect(result).toEqual({ status: 'cancelled' });
    expect(localReads).toEqual([query]);
  } finally {
    fixture.close();
  }
});
