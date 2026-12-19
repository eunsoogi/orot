import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const strawberry = '푸른샘 딸기 요구르트';
const tagged = strawberry + ' [상표=푸른샘]';
const decoys = Array.from({ length: 8 }, (_, i) => '보관 안내 ' + i);

test.each([
  '푸른샘 요구르트 (플레인)',
  '푸른샘 요구르트 (블루베리)',
  '푸른샘 요구르트 (블루베리) [저지방]',
  '푸른샘 요구르트 (저지방(블루베리))',
  '푸른샘요구르트(저지방(블루베리))',
  '푸른샘 (블루베리 요구르트)',
  '푸른샘 요구르트 (블루베리) 4개입',
  '푸른샘 요구르트 (블루베리]',
  '푸른샘 (블루베리 요구르트) 4개입',
  '푸른샘 (블루베리)요구르트',
] as const)(
  'does not confuse an exact different package with a paired descriptor: %s',
  async title => {
    const fixture = await printedMeal('registration', {
      reply: tagged,
      extraProducts: [['different-descriptor', title, 5, 12000]],
      photos: 2,
      groups: async ids => packageLabelGroupsFixture(ids, [decoys, [title]]),
    });
    try {
      await fixture.run();
      expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        { name: strawberry, foodRef: null, nutritionSource: null },
      ]);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(title);
    } finally {
      fixture.close();
    }
  },
);

test.each([
  '푸른샘 쿠키 (요구르트)',
  '푸른샘쿠키(요구르트)',
  '푸른샘 쿠키 (플레인) [요구르트]',
  '푸른샘 쿠키 (요구르트]',
  '푸른샘 쿠키 (요구르트) 4개입',
  '푸른샘 (쿠키 (요구르트맛)) 4개입',
] as const)(
  'keeps the confirmed product when an unrelated paired descriptor says yogurt: %s',
  async unrelated => {
    const fixture = await printedMeal('registration', {
      reply: tagged,
      extraProducts: [['unrelated-descriptor', unrelated, 5, 7500]],
      photos: 2,
      groups: async ids =>
        packageLabelGroupsFixture(ids, [[strawberry], [unrelated]]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        { name: strawberry, foodRef: { code: 'blue-spring-original' } },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('the same exact parenthesized official product still links', async () => {
  const actual = '푸른샘 요구르트 (플레인)';
  const fixture = await printedMeal('registration', {
    reply: '푸른샘 요구르트 플레인 [상표=푸른샘]',
    extraProducts: [['actual-plain-package', actual, 5, 12000]],
    labels: async () => [actual],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { foodRef: { code: 'actual-plain-package' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('a verified representative locates a nonterminal class in an exact rival title', async () => {
  const rival = '푸른샘 요구르트 블루베리';
  const fixture = await printedMeal('registration', {
    reply: tagged,
    extraProducts: [
      ['literal-representative', rival, 5, 12000, 2, '125g', '30g', 7, 8],
    ],
    photos: 2,
    groups: async ids =>
      packageLabelGroupsFixture(ids, [[strawberry], [rival]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: strawberry, foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('sharing a catalog category and descriptor-only representative is not enough to defeat an exact product', async () => {
  const actual = '푸른샘 복숭아 요구르트';
  const cookie = '푸른샘 쿠키 (요구르트)';
  const fixture = await printedMeal('registration', {
    reply: actual + ' [상표=푸른샘]',
    extraProducts: [
      ['literal-representative-real', actual, 5, 10000, 2, '125g', '30g', 7, 8],
      [
        'descriptor-only-representative',
        cookie,
        5,
        7500,
        2,
        '125g',
        '30g',
        7,
        8,
      ],
    ],
    photos: 2,
    groups: async ids => packageLabelGroupsFixture(ids, [[actual], [cookie]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: actual, foodRef: { code: 'literal-representative-real' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('a genuine possible nonterminal class rival cannot license an unobserved original SKU', async () => {
  const fixture = await printedMeal('registration', {
    reply: '포테토칩 오리지널 [상표=농심]',
    labels: async () => ['농심 포테토칩 스위트콘맛'],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: '포테토칩 오리지널', foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('an exact echoed package cannot choose among distinct matching official serving records', async () => {
  const actual = '푸른샘 요구르트 (플레인)';
  const fixture = await printedMeal('registration', {
    reply: '푸른샘 요구르트 플레인 [상표=푸른샘]',
    extraProducts: [
      ['plain-first', actual, 5, 12000],
      ['plain-other-size', actual, 5, 8000, 2, '210g', '90g'],
    ],
    labels: async () => [actual],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});
