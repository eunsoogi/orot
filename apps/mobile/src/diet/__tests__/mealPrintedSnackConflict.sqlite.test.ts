import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const reply = '포테도치\n새우깡\n콘스낵';
const original = '농심 포테토칩 오리지널 125g';
const official = { code: 'potato-original' };

describe.each(['manual', 'registration'] as const)(
  '%s comparable retained snack evidence',
  trigger => {
    test.each([
      ['distinct verified variety', '농심 포테토칩 스위트콘맛 125g'],
      ['distinct verified variety without weight', '농심 포테토칩 스위트콘맛'],
      ['different package size not indexed', '농심 포테토칩 오리지널 60g'],
      ['equivalent package size spelling', '농심 포테토칩 오리지널 0.125kg'],
      ['not a comparable dimension', '농심 포테토칩 오리지널 60mL'],
      ['unrecognized variant', '농심 포테토칩 푸른맛 125g'],
      ['unrelated producer', '삼양 포테토칩 스위트콘맛 125g'],
      ['different printed signs', '농심 포테토칩 오리지널+ 60g'],
    ] as const)(
      'retains the recognized lexical All result without borrowing a printed variant: %s',
      async (_scenario, rival) => {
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
                name: '포테토칩 오리지널',
                foodRef: official,
                portion: 1,
                nutrientsPerServing: { energyKcal: 150 },
              },
              { name: '새우깡', foodRef: { code: 'shrimp' } },
              {
                name: '콘스낵',
                foodRef: { kind: 'official_db', code: 'corn-branded' },
                nutrientsPerServing: { energyKcal: 141 },
              },
            ]);
            expect(
              items?.every(item => item.enteredQuantity === undefined),
            ).toBe(true);
          } finally {
            fixture.close();
          }
        }
      },
    );
  },
);
