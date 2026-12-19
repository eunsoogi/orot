import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const strawberry = '푸른샘 딸기 요구르트';
const blueberry = '푸른샘 블루베리 요구르트';
const tagged = strawberry + ' [상표=푸른샘]';
const decoys = Array.from({ length: 8 }, (_, i) => '보관 안내 ' + i);

test.each([false, true])(
  'one independently verified same-maker flavor cannot establish another flavor (%j)',
  async reverse => {
    const fixture = await printedMeal('registration', {
      reply: tagged,
      extraProducts: [['blue-spring-blueberry', blueberry, 5, 12000]],
      photos: 2,
      groups: async ids =>
        packageLabelGroupsFixture(
          ids,
          reverse ? [[blueberry], decoys] : [decoys, [blueberry]],
        ),
    });
    try {
      await fixture.run();
      expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(blueberry);
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: strawberry,
          foodRef: { kind: 'official_db', code: 'blue-spring-original' },
          nutrientsPerServing: { energyKcal: 27 },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('an identical OEM cannot merge distinct retail package IDs', async () => {
  const claimed = '햇빛농원 딸기 요구르트';
  const printed = '별빛정원 딸기 요구르트';
  const fixture = await printedMeal('manual', {
    reply: claimed,
    extraProducts: [
      ['same-oem-wrong-retail', claimed, 5, 9010],
      ['same-oem-real-retail', printed, 5, 8020],
    ],
    labels: async () => [printed],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: claimed,
        foodRef: { kind: 'official_db', code: 'same-oem-wrong-retail' },
        nutrientsPerServing: { energyKcal: 27.03 },
      },
    ]);
    expect(fixture.example).not.toHaveBeenCalled();
  } finally {
    fixture.close();
  }
});

test('an unrelated exact printed food does not revoke the genuinely verified product', async () => {
  const unrelated = '달빛뜰 바나나 우유';
  const fixture = await printedMeal('registration', {
    reply: tagged,
    extraProducts: [['unrelated-milk', unrelated, 6, 6000]],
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
});

test('a literal same-maker flavor cannot displace the exact strawberry All result', async () => {
  const fixture = await printedMeal('registration', {
    reply: tagged,
    extraProducts: [['qualified-blueberry', '블루베리 요구르트', 5, 12000]],
    labels: async () => [blueberry],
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
  } finally {
    fixture.close();
  }
});

test('exact printed retail product is retained even if the official maker is a separate OEM', async () => {
  const retail = '햇빛농원 딸기 요구르트';
  const fixture = await printedMeal('manual', {
    reply: retail,
    extraProducts: [['actual-retail', retail, 5, 9010]],
    labels: async () => [retail],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: retail, foodRef: { code: 'actual-retail' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('a verified matching label does not erase another verified same-form rival', async () => {
  const fixture = await printedMeal('manual', {
    reply: tagged,
    extraProducts: [['blue-spring-blueberry', blueberry, 5, 12000]],
    photos: 2,
    groups: async ids =>
      packageLabelGroupsFixture(ids, [[strawberry], [blueberry]]),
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
  } finally {
    fixture.close();
  }
});

const compact = (label: string) => label.replace(/ /gu, '');

test.each([
  ['model output', compact(strawberry) + ' [상표=푸른샘]', blueberry],
  ['on-device OCR', tagged, compact(blueberry)],
  ['both sides', compact(strawberry) + ' [상표=푸른샘]', compact(blueberry)],
] as const)(
  'normalized official IDs do not depend on spacing in %s',
  async (_side, reply, label) => {
    const fixture = await printedMeal('registration', {
      reply,
      extraProducts: [['blue-spring-blueberry', blueberry, 5, 12000]],
      photos: 2,
      groups: async ids => packageLabelGroupsFixture(ids, [decoys, [label]]),
    });
    try {
      await fixture.run();
      expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: strawberry,
          foodRef: { kind: 'official_db', code: 'blue-spring-original' },
          nutrientsPerServing: { energyKcal: 27 },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('compact maker-qualified rival cannot change the exact strawberry All result', async () => {
  const fixture = await printedMeal('registration', {
    reply: tagged,
    extraProducts: [['qualified-blueberry', '블루베리 요구르트', 5, 12000]],
    labels: async () => [compact(blueberry)],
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
  } finally {
    fixture.close();
  }
});

test('the same official product stays linked when its actual printed label is compact', async () => {
  const fixture = await printedMeal('registration', {
    reply: tagged,
    labels: async () => [compact(strawberry)],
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
