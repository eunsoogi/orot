import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const cooperativeTitle = '서울우유 검증두부';
const coop = [
  'cooperative',
  cooperativeTitle,
  12,
  9000,
  2,
  '100g',
  '30g',
] as const;
const conflictingCoop = [
  'cooperative-rival',
  cooperativeTitle,
  12,
  9400,
  2,
  '100g',
  '30g',
] as const;
const foreignCoop = [
  'foreign-retail',
  cooperativeTitle,
  4,
  9500,
  2,
  '100g',
  '30g',
] as const;
const directCompany = [
  'direct-company',
  cooperativeTitle,
  10,
  7000,
  2,
  '100g',
  '30g',
] as const;
const bareCoop = ['bare-coop', '검증두부', 12, 9000, 2, '100g', '30g'] as const;

describe.each(['registration', 'manual'] as const)(
  '%s: official ranking with a cooperative title',
  trigger => {
    test.each([
      [
        'literal retail title follows unqualified All tie order',
        cooperativeTitle,
        [foreignCoop, coop],
        foreignCoop[0],
        28.5,
      ],
      [
        'a weight matching both retail rows cannot decide the tie',
        cooperativeTitle + ' 100g',
        [foreignCoop, coop],
        foreignCoop[0],
        28.5,
      ],
      ['sole cooperative exact product', cooperativeTitle, [coop], coop[0], 27],
      [
        'measured sole cooperative exact product',
        cooperativeTitle + ' 100g',
        [coop],
        coop[0],
        27,
      ],
      [
        'stronger exact legal producer still ranks first',
        cooperativeTitle,
        [coop, directCompany, foreignCoop],
        directCompany[0],
        21,
      ],
      [
        'a bare producer stem cannot replace the literal All result',
        cooperativeTitle,
        [bareCoop, foreignCoop],
        foreignCoop[0],
        28.5,
      ],
      [
        'a sole foreign literal remains its own reference',
        cooperativeTitle,
        [foreignCoop],
        foreignCoop[0],
        28.5,
      ],
      [
        'a size conflicting with both rows cannot veto the All result',
        cooperativeTitle + ' 200g',
        [coop, foreignCoop],
        coop[0],
        27,
      ],
      [
        'true cooperative ties keep only the first row’s nutrients',
        cooperativeTitle,
        [conflictingCoop, coop, foreignCoop],
        conflictingCoop[0],
        28.2,
      ],
    ] as const)('%s', async (_, label, extraProducts, code, energyKcal) => {
      const fixture = await printedMeal(trigger, {
        reply: cooperativeTitle + ' [상표=서울우유]',
        labels: async () => [label],
        extraProducts,
      });
      try {
        await fixture.run();
        const items = (await fixture.saved())!.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: cooperativeTitle,
            foodRef: { kind: 'official_db', code },
            servingAmount: 30,
            servingUnit: 'g',
            portion: 1,
            nutrientsPerServing: { energyKcal },
          },
        ]);
        expect(items[0]?.enteredQuantity).toBeUndefined();
      } finally {
        fixture.close();
      }
    });
  },
);
