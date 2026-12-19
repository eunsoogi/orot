import { emptyMealNutrients } from '@orot/domain';
import { createCustomFood, listCustomFoods } from '@orot/storage';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const reply = '토마토 새우 볶음밥';
const weak = ['weak', '매콤 토마토 새우 볶음밥 토핑', null, 6100, 1] as const;
const strong = ['strong', '새우 토마토 볶음밥', null, 9500, 1] as const;
const named = (code: string, name: string, maker = 17, energy = 5000) =>
  [
    code,
    name,
    maker,
    energy,
    2,
    '200mL',
    '200mL',
    undefined,
    15,
    null,
    16,
  ] as const;

async function inspect(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
  query: string,
) {
  const list = await searchMealFoods(
    {
      listCustomFoods: () => listCustomFoods(fixture.database),
      openReference: fixture.openReference,
    },
    query,
    'all',
  );
  await fixture.run();
  const saved = (await fixture.saved())?.meal.menuItems[0];
  const ref = saved?.foodRef;
  return {
    visible: list.map(row =>
      row.kind === 'public' ? row.food.code : row.food.id,
    ),
    selected:
      ref?.kind === 'official_db'
        ? ref.code
        : ref?.kind === 'custom_food'
          ? ref.id
          : null,
    title: saved?.name,
    fiber: saved?.nutrientsPerServing.fiberG,
    entered: saved?.enteredQuantity,
  };
}

async function populatePersonalPage(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
) {
  for (let index = 0; index < 30; index++)
    await createCustomFood(fixture.database, {
      id: `private-${index}`,
      name: `${reply} 토핑 ${index}`,
      servingAmount: 100,
      servingUnit: 'g',
      servingLabel: '100 g',
      source: 'user_custom',
      nutrients: { ...emptyMealNutrients(), energyKcal: 42 },
      estimatedBy: null,
      createdAt: '2099-01-01T00:00:00.000Z',
      updatedAt: '2099-01-01T00:00:00.000Z',
      lastUsedAt: null,
    });
}

const pairs = [
  ['합성 칸토 소다250 A+C', '합성 칸토 소다250 A-C'],
  ['합성 칸토 소다250 A-C', '합성 칸토 소다250 A+C'],
  ['합성 칸토 소다250 AC', '합성 칸토 소다250 A+C'],
  ['합성 광휘 음료 X3.2', '합성 광휘 음료 X3,2'],
  ['합성 광휘 음료 X3,2', '합성 광휘 음료 X3.2'],
  ['합성 광휘 음료 Ｘ３，２', '합성 광휘 음료 X3.2'],
  ['합성 오로라 코랄 콜라', '합성 오로라 코랄 콜라 제로 탄산음료'],
  ['합성 오로라 코랄 콜라 제로 탄산음료', '합성 오로라 코랄 콜라'],
  ['달벚 바나나 우유', '달벚 바나나 우유 캔디'],
  ['달벚 바나나 우유 캔디', '달벚 바나나 우유'],
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s shares the food picker score',
  trigger => {
    test.each(['keyword', 'personal'] as const)(
      'a full %s page cannot hide a stronger hit from the other lane',
      async lane => {
        const exact = ['public-exact', reply, null, 9500, 1] as const;
        const extraProducts =
          lane === 'keyword'
            ? [
                ...Array.from(
                  { length: 30 },
                  (_, index) =>
                    [
                      `weak-${index}`,
                      `${weak[1]} ${index}`,
                      null,
                      6100,
                      1,
                    ] as const,
                ),
                strong,
              ]
            : [exact];
        const fixture = await printedMeal(trigger, { reply, extraProducts });
        try {
          if (lane === 'personal') await populatePersonalPage(fixture);
          const result = await inspect(fixture, reply);
          const expected = lane === 'personal' ? exact[0] : strong[0];
          expect(result.visible).toHaveLength(30);
          expect([result.visible[0], result.selected]).toEqual([
            expected,
            expected,
          ]);
        } finally {
          fixture.close();
        }
      },
    );

    test.each(pairs)(
      'the stronger observed %s beats but does not exclude %s',
      async (title, variant) => {
        const fixture = await printedMeal(trigger, {
          reply: title,
          extraProducts: [named('variant', variant), named('actual', title, 4)],
        });
        try {
          const result = await inspect(fixture, title);
          expect(result.visible[0]).toBe('actual');
          expect(result.visible).toContain('variant');
          expect([result.selected, result.fiber, result.entered]).toEqual([
            'actual',
            null,
            undefined,
          ]);
        } finally {
          fixture.close();
        }
      },
    );

    test.each([
      ['합성 오로라 코랄 콜라', '합성 오로라 코랄 콜라 제로 탄산음료'],
      ['달벚 바나나 우유', '달벚 바나나 우유 캔디'],
    ])(
      'a lone weaker source may link without renaming %s',
      async (title, variant) => {
        const fixture = await printedMeal(trigger, {
          reply: title,
          extraProducts: [named('sole', variant)],
        });
        try {
          expect(await inspect(fixture, title)).toMatchObject({
            visible: ['sole'],
            selected: 'sole',
            title,
            fiber: null,
            entered: undefined,
          });
        } finally {
          fixture.close();
        }
      },
    );

    test('ties keep source order, not code or nutrient values', async () => {
      const title = '합성 백합 라임 티';
      const fixture = await printedMeal(trigger, {
        reply: title,
        extraProducts: [
          named('zz-first', title),
          named('aa-second', title, 4, 5200),
        ],
      });
      try {
        expect(await inspect(fixture, title)).toMatchObject({
          visible: ['zz-first', 'aa-second'],
          selected: 'zz-first',
          fiber: null,
          entered: undefined,
        });
      } finally {
        fixture.close();
      }
    });
  },
);
