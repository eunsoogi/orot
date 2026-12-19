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
        'the ordinary yogurt outranks its jelly representative alias',
        '요구르트',
        descriptor,
        'blue-spring-original',
      ],
      [
        'a complete literal title still resolves when a qualifier is flattened',
        '푸른샘 요구르트 소프트 젤리 플레인',
        descriptor,
        descriptor[0],
      ],
      [
        'a wrapped jelly does not overtake a stronger ordinary yogurt',
        '요구르트',
        wholeWrapper,
        'blue-spring-original',
      ],
      [
        'a nested jelly descriptor does not overtake a stronger yogurt',
        '요구르트',
        boxedDescriptor,
        'blue-spring-original',
      ],
      [
        'a sole parenthetical jelly source leaves the bare name intact',
        '합성650',
        declared,
        declared[0],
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
        'a returned jelly does not change the outer declared liquid name',
        '합성650 음료 (젤리)',
        declared,
        declared[0],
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
          expectedCode === 'blue-spring-original'
            ? 27
            : expectedCode === namedDrink[0]
              ? 100
              : 30,
        );
        expect(item?.enteredQuantity).toBeUndefined();
        if (expectedCode === declared[0] && !reply.includes('(젤리)'))
          expect(item?.name).toBe(reply);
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
