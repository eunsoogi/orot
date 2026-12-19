import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

function reference(code: string, title: string) {
  return [code, title, 5, 30000, 2, '10g', '10g', 7, 18, null, 2] as const;
}
const descriptor = reference(
  'descriptor-jelly',
  '푸른샘 요구르트 소프트 젤리 (플레인)',
);
const wholeWrapper = reference(
  'wrapped-jelly',
  '(푸른샘 요구르트 소프트 젤리)',
);
const declared = reference('declared-jelly', '합성650 (젤리)');
const namedDrink = [
  'named-drink',
  '합성650 음료 (플레인)',
  5,
  5000,
  2,
  '200mL',
  '200mL',
  undefined,
  15,
  null,
  16,
] as const;
const boxedDescriptor = reference(
  'nested-descriptor-jelly',
  '푸른샘 요구르트 소프트 젤리 [유형(플레인)] (4개입)',
);

describe.each(['manual', 'registration'] as const)(
  '%s literal retail descriptor',
  flow => {
    test.each([
      [
        'a visible outside form governs over the representative name',
        '요구르트',
        descriptor,
        null,
      ],
      [
        'a complete literal title still resolves when a qualifier is flattened',
        '푸른샘 요구르트 소프트 젤리 플레인',
        descriptor,
        descriptor[0],
      ],
      [
        'an entirely wrapped title still states a real food form',
        '요구르트',
        wholeWrapper,
        null,
      ],
      [
        'a nested qualifier or package count does not erase the jelly',
        '요구르트',
        boxedDescriptor,
        null,
      ],
      [
        'an exact parenthetical form cannot supply bare beverage nutrition',
        '합성650',
        declared,
        null,
      ],
      [
        'a declared parenthetical jelly is eligible to use its real source',
        '합성650 (젤리)',
        declared,
        declared[0],
      ],
      [
        'current printed evidence supports the explicit parenthetical form',
        '합성650 (젤리)',
        declared,
        declared[0],
        ['합성650 (젤리) 10g'],
      ],
      [
        'a neutral qualifier leaves an actual drink eligible',
        '합성650 음료 플레인',
        namedDrink,
        namedDrink[0],
      ],
      [
        'an outer liquid form cannot be changed by a conflicting jelly descriptor',
        '합성650 음료 (젤리)',
        declared,
        null,
      ],
    ] as const)('%s', async (...testCase) => {
      const [_description, reply, row, expectedCode, labels] = testCase;
      const meal = await printedMeal(flow, {
        reply,
        extraProducts: [row],
        labels: async () => labels ?? [],
      });
      try {
        await meal.run();
        const item = (await meal.saved())?.meal.menuItems.at(-1);
        expect(item).toBeDefined();
        expect(
          item?.foodRef?.kind === 'official_db' ? item.foodRef.code : null,
        ).toBe(expectedCode);
        expect(item?.nutrientsPerServing.energyKcal).toBe(
          expectedCode ? (expectedCode === namedDrink[0] ? 100 : 30) : null,
        );
        expect(item?.enteredQuantity).toBeUndefined();
      } finally {
        meal.close();
      }
    });
  },
);

const photoTitle = '푸른샘 요구르트 소프트 젤리 (플레인)';
const official = [
  'descriptor-exact-photo-jelly',
  photoTitle,
  5,
  30000,
  2,
  '10g',
  '10g',
  7,
  18,
  null,
  2,
] as const;
test.each(['manual', 'registration'] as const)(
  '%s preserves the exact actually photographed parenthetical jelly title',
  async trigger => {
    const f = await printedMeal(trigger, {
      reply: photoTitle + ' [상표=푸른샘]',
      extraProducts: [official],
      labels: async () => [photoTitle],
    });
    try {
      await f.run();
      const item = (await f.saved())?.meal.menuItems.at(-1);
      expect(item).toMatchObject({
        name: photoTitle,
        foodRef: { code: official[0], kind: 'official_db' },
        nutritionSource: 'official_db',
        nutrientsPerServing: { energyKcal: 30 },
        portion: 1,
      });
      expect(item?.enteredQuantity).toBeUndefined();
    } finally {
      f.close();
    }
  },
);
