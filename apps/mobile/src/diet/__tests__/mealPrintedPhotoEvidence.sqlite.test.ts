import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const firstProduct = '푸른샘 딸기 요구르트';
const rival = '달빛뜰 딸기 요구르트';
const decoys = Array.from({ length: 8 }, (_, index) => `보관 안내 ${index}`);

test.each(['요구르트', '딸기 요구르트'])(
  'a valid second-photo label follows eight unrelated first-photo lines: %s',
  async reply => {
    const fixture = await printedMeal('manual', {
      reply,
      photos: 2,
      groups: async ids =>
        packageLabelGroupsFixture(ids, [decoys, [firstProduct]]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: firstProduct,
          foodRef: { code: 'blue-spring-original' },
        },
      ]);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(
        firstProduct,
      );
    } finally {
      fixture.close();
    }
  },
);

test.each(['요구르트', '딸기 요구르트'])(
  'a rival on another photo cannot replace the original request: %s',
  async reply => {
    const fixture = await printedMeal('manual', {
      reply,
      photos: 2,
      groups: async ids =>
        packageLabelGroupsFixture(ids, [
          [firstProduct, ...decoys.slice(1)],
          [...decoys.slice(0, 5), rival],
        ]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: reply,
          foodRef:
            reply === '요구르트'
              ? null
              : { kind: 'official_db', code: 'blue-spring-original' },
          nutrientsPerServing: { energyKcal: reply === '요구르트' ? null : 27 },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each([false, true])(
  'same-photo rival order does not change the original All result (%j)',
  async reverse => {
    const evidence = [firstProduct, ...decoys.slice(1, 5), rival];
    const fixture = await printedMeal('manual', {
      reply: '딸기 요구르트',
      photos: 2,
      groups: async ids =>
        packageLabelGroupsFixture(
          ids,
          reverse ? [decoys, evidence] : [evidence, decoys],
        ),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: '딸기 요구르트',
          foodRef: { kind: 'official_db', code: 'blue-spring-original' },
          nutrientsPerServing: { energyKcal: 27 },
        },
      ]);
      expect(fixture.example).not.toHaveBeenCalled();
    } finally {
      fixture.close();
    }
  },
);

test.each([false, true])(
  'does not choose among different official codes and serving bases (%j)',
  async reverse => {
    const product = [
      'second-official-pack',
      firstProduct,
      5,
      7280,
      2,
      '390g',
      '65g',
    ] as const;
    const fixture = await printedMeal('manual', {
      photos: 2,
      extraProducts: [product],
      groups: async ids =>
        packageLabelGroupsFixture(
          ids,
          reverse ? [[firstProduct], []] : [[], [firstProduct]],
        ),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        { name: '요구르트', foodRef: null, nutritionSource: null },
      ]);
      expect(fixture.example).not.toHaveBeenCalled();
    } finally {
      fixture.close();
    }
  },
);

test.each([
  ['an incomplete group', 'incomplete'],
  ['a differently sized rival', 'rival-size'],
  ['a group for an unsent photo', 'unsent'],
] as const)('never binds a product from %s', async (_title, condition) => {
  const fixture = await printedMeal('manual', {
    photos: 2,
    groups: async ids => [
      { photoId: ids[0]!, lines: [firstProduct], complete: true },
      {
        photoId: condition === 'unsent' ? 'not-approved' : ids[1]!,
        lines: condition === 'rival-size' ? [rival + ' 300mL'] : decoys,
        complete: condition !== 'incomplete',
      },
    ],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: '요구르트', foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('the same printed label on two admitted photos is one identity proof', async () => {
  const fixture = await printedMeal('manual', {
    photos: 2,
    groups: async ids =>
      packageLabelGroupsFixture(ids, [[firstProduct], [firstProduct]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: firstProduct, foodRef: { code: 'blue-spring-original' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('an unmeasured exact echo leaves true All ties in search order with their own serving', async () => {
  const fixture = await printedMeal('manual', {
    reply: firstProduct,
    extraProducts: [
      ['another-package', firstProduct, 5, 6000, 2, '480g', '80g'],
    ],
    groups: async ids => packageLabelGroupsFixture(ids, [[firstProduct]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: firstProduct,
        foodRef: { kind: 'official_db', code: 'another-package' },
        servingAmount: 80,
        servingUnit: 'g',
        nutrientsPerServing: { energyKcal: 48 },
        portion: 1,
      },
    ]);
    expect(fixture.example).not.toHaveBeenCalled();
  } finally {
    fixture.close();
  }
});
