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
  '%s: observed cooperative package',
  trigger => {
    test.each([
      [
        'literal retail name with a foreign rival',
        cooperativeTitle,
        [foreignCoop, coop],
        coop[0],
        27,
      ],
      [
        'measured exact retail name',
        cooperativeTitle + ' 100g',
        [foreignCoop, coop],
        coop[0],
        27,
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
        'brand stem cannot qualify a bare product name',
        cooperativeTitle,
        [bareCoop, foreignCoop],
        null,
        null,
      ],
      [
        'foreign literal does not become a cooperative',
        cooperativeTitle,
        [foreignCoop],
        null,
        null,
      ],
      [
        'wrong package amount with a whole label',
        cooperativeTitle + ' 200g',
        [coop, foreignCoop],
        null,
        null,
      ],
      [
        'same cooperative references with conflicting values',
        cooperativeTitle,
        [conflictingCoop, coop, foreignCoop],
        null,
        null,
      ],
    ] as const)('%s', async (_, label, extraProducts, code, energyKcal) => {
      const fixture = await printedMeal(trigger, {
        reply: cooperativeTitle + ' [상표=서울우유]',
        labels: async () => [label],
        extraProducts,
      });
      try {
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          {
            foodRef: code ? { kind: 'official_db', code } : null,
            portion: 1,
            nutrientsPerServing: { energyKcal },
          },
        ]);
      } finally {
        fixture.close();
      }
    });
  },
);
