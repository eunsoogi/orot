import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const reply = '포테도치\n새우깡\n콘스낵';
const original = '농심 포테토칩 오리지널 125g';
const official = { code: 'potato-original' };

describe.each(['manual', 'registration'] as const)(
  '%s comparable retained snack evidence',
  trigger => {
    test.each([
      ['distinct verified variety', '농심 포테토칩 스위트콘맛 125g', true],
      [
        'distinct verified variety without weight',
        '농심 포테토칩 스위트콘맛',
        true,
      ],
      [
        'different package size not indexed',
        '농심 포테토칩 오리지널 60g',
        true,
      ],
      [
        'equivalent package size spelling',
        '농심 포테토칩 오리지널 0.125kg',
        false,
      ],
      ['not a comparable dimension', '농심 포테토칩 오리지널 60mL', false],
      ['unrecognized variant', '농심 포테토칩 푸른맛 125g', false],
      ['unrelated producer', '삼양 포테토칩 스위트콘맛 125g', false],
      ['different printed signs', '농심 포테토칩 오리지널+ 60g', false],
    ] as const)(
      'does not let label order change %s',
      async (_scenario, rival, withhold) => {
        for (const packaging of [
          [original, rival],
          [rival, original],
        ]) {
          const fixture = await printedMeal(trigger, {
            reply,
            labels: async () => [...packaging, '농심 새우깡'],
          });
          try {
            await fixture.run();
            const items = (await fixture.saved())?.meal.menuItems;
            expect(items).toMatchObject([
              {
                name: withhold ? '포테도치' : '포테토칩 오리지널',
                foodRef: withhold ? null : official,
                portion: 1,
                nutrientsPerServing: { energyKcal: withhold ? null : 150 },
              },
              { name: '새우깡', foodRef: { code: 'shrimp' } },
              { name: '콘스낵', foodRef: null },
            ]);
            expect(items?.[0]?.enteredQuantity).toBeUndefined();
          } finally {
            fixture.close();
          }
        }
      },
    );
  },
);
