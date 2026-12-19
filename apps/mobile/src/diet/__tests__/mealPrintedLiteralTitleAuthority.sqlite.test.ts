import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const strawberry = '푸른샘 딸기 요구르트';
const tagged = strawberry + ' [상표=푸른샘]';
const decoys = Array.from({ length: 8 }, (_, i) => '보관 안내 ' + i);
const visible = '빙그레 바나나맛 우유';
const oldClaim = '서울우유요구르트';
const compact = (label: string) => label.replace(/ /gu, '');

test.each([
  ['푸른샘 요구르트 블루베리맛', '푸른샘 요구르트 블루베리맛'],
  ['푸른샘 요구르트 (블루베리맛)', '푸른샘 요구르트 (블루베리맛)'],
  ['푸른샘 요구르트 (블루베리맛)', '푸른샘 요구르트 블루베리맛'],
  ['요구르트 (블루베리맛)', '푸른샘 요구르트 블루베리맛'],
  ['푸른샘 요구르트 (블루베리맛)', compact('푸른샘 요구르트 블루베리맛')],
  ['요구르트 (블루베리맛)', compact('푸른샘 요구르트 블루베리맛')],
  ['푸른샘 요구르트 아몬드 향', '푸른샘 요구르트 아몬드 향'],
] as const)(
  'a documented postfix flavor cannot supply a different SKU (%s / %s)',
  async (title, label) => {
    const fixture = await printedMeal('registration', {
      reply: tagged,
      extraProducts: [['blueberry-postfix', title, 5, 12000]],
      photos: 2,
      groups: async ids => packageLabelGroupsFixture(ids, [decoys, [label]]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: strawberry,
          foodRef: { kind: 'official_db', code: 'blue-spring-original' },
          nutrientsPerServing: { energyKcal: 27 },
        },
      ]);
      expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
    } finally {
      fixture.close();
    }
  },
);

test('an unrelated confirmed product stays unrelated when yogurt is only its postfix flavor', async () => {
  const cookie = '푸른샘 쿠키 (요구르트맛)';
  const fixture = await printedMeal('registration', {
    reply: tagged,
    extraProducts: [['unrelated-cookie', cookie, 5, 7600]],
    photos: 2,
    groups: async ids =>
      packageLabelGroupsFixture(ids, [[strawberry], [cookie]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: strawberry, foodRef: { code: 'blue-spring-original' } },
    ]);
  } finally {
    fixture.close();
  }
});

describe.each(['manual', 'registration'] as const)(
  '%s verified package nutrition',
  trigger => {
    test.each([
      ['literal exact title', visible + ' 240g', null, 200],
      [
        'literal title conflicting with metadata',
        visible + ' 240g',
        '200g',
        200,
      ],
      ['bare title with only matching serving', visible, null, 240],
    ] as const)(
      'keeps title and physical proof independent (%s)',
      async (_case, title, weight, servingAmount) => {
        const fixture = await printedMeal(trigger, {
          reply: oldClaim,
          extraProducts: [
            ['wrong-yogurt', oldClaim, 12, 9600],
            [
              'literal-package',
              title,
              13,
              8700,
              2,
              weight,
              title === visible ? '240g' : '200g',
            ],
          ],
          labels: async () => [visible + ' 240 g'],
        });
        try {
          await fixture.run();
          const item = (await fixture.saved())?.meal.menuItems[0];
          expect(item).toMatchObject({
            portion: 1,
            name: visible,
            foodRef: { kind: 'official_db', code: 'literal-package' },
            nutritionSource: 'official_db',
            servingAmount,
            servingUnit: 'g',
            nutrientsPerServing: {
              energyKcal: servingAmount === 200 ? 174 : 208.8,
            },
          });
          expect(item?.enteredQuantity).toBeUndefined();
          expect(mealFoodPortionLabel(item!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );
  },
);
