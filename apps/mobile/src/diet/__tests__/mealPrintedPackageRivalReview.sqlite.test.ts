import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const wrong = '서울우유요구르트';
const actual = '빙그레 바나나맛우유';
const conflict = '빙그레 멜론맛우유';
const knownWrong = ['public-shape-wrong-yogurt', wrong, 10, 13000] as const;
const alternateOEM = ['public-shape-oem-yogurt', wrong, 12, 13000] as const;
const knownActual = ['public-shape-visible-milk', actual, 9, 7200] as const;
const knownConflict = [
  'public-shape-conflicting-milk',
  conflict,
  9,
  10500,
] as const;

test.each(['registration', 'manual'] as const)(
  'one differently branded visible package beats an exact but wrong combined official OEM title on %s',
  async trigger => {
    const fixture = await printedMeal(trigger, {
      reply: wrong,
      extraProducts: [alternateOEM, knownActual],
      labels: async () => [actual],
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: actual,
          foodRef: { code: 'public-shape-visible-milk' },
          nutritionSource: 'official_db',
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each([false, true])(
  'two different package labels for the same single-claim photo stay unlinked in both line orders %s',
  async reverse => {
    const fixture = await printedMeal('manual', {
      reply: wrong,
      extraProducts: [knownWrong, knownActual, knownConflict],
      labels: async () => (reverse ? [conflict, actual] : [actual, conflict]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        { name: wrong, foodRef: null, nutritionSource: null },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('a partial photo group containing the alternative product cannot authorize either replacement or original nutrition', async () => {
  const fixture = await printedMeal('manual', {
    reply: wrong,
    extraProducts: [knownWrong, knownActual],
    groups: async ids =>
      packageLabelGroupsFixture(ids, [[actual]]).map(group => ({
        ...group,
        complete: false,
      })),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: wrong, foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('the model-named exact legacy claim sharing no words with the sole admitted package must not link when second model item is an unrelated banana', async () => {
  const fixture = await printedMeal('manual', {
    reply: wrong + '\n바나나',
    extraProducts: [
      knownWrong,
      knownActual,
      ['fresh-banana', '바나나', null, 9000, 1],
    ],
    labels: async () => [actual],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: wrong, foodRef: null, nutritionSource: null },
      { name: '바나나', foodRef: { code: 'fresh-banana' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('a verified other maker’s yogurt cannot replace an unconfirmed cooperative’s yogurt', async () => {
  const fixture = await printedMeal('registration', {
    reply: wrong,
    extraProducts: [alternateOEM],
    labels: async () => ['푸른샘 딸기 요구르트'],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: wrong, foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test.each(['registration', 'manual'] as const)(
  'exact visible bottled product cannot inherit an identically named prepared dish on %s',
  async trigger => {
    const label = '달빛뜰 멀티비타민 음료';
    const fixture = await printedMeal(trigger, {
      reply: label,
      extraProducts: [
        ['prepared-dish-decoy', label, null, 9700, 0],
        ['exact-bottled-processed', label, 6, 3200],
      ],
      labels: async () => [label],
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: label,
          foodRef: { code: 'exact-bottled-processed', kind: 'official_db' },
          nutritionSource: 'official_db',
          nutrientsPerServing: { energyKcal: 9.6 },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each([false, true])(
  'when two complete visible rival packages disagree with one multi-detection assertion, unproved official nutrition stays absent in both line orders %s',
  async reverse => {
    const fixture = await printedMeal('manual', {
      reply: wrong + '\n바나나',
      extraProducts: [
        knownWrong,
        knownActual,
        knownConflict,
        ['fresh-banana', '바나나', null, 9000, 1],
      ],
      labels: async () => (reverse ? [conflict, actual] : [actual, conflict]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        { name: wrong, foodRef: null, nutritionSource: null },
        { name: '바나나', foodRef: { code: 'fresh-banana' } },
      ]);
    } finally {
      fixture.close();
    }
  },
);
test('a matching visible product does not let another unrelated exact recognized package inherit nutrition', async () => {
  const fixture = await printedMeal('manual', {
    reply: wrong + '\n' + actual,
    extraProducts: [knownWrong, knownActual, knownConflict],
    labels: async () => [actual, conflict],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: wrong, foodRef: null, nutritionSource: null },
      { name: actual, foodRef: { code: 'public-shape-visible-milk' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('a visible bottled product alongside an independent banana cannot inherit the identically named prepared dish', async () => {
  const label = '달빛뜰 멀티비타민 음료';
  const fixture = await printedMeal('manual', {
    reply: label + '\n바나나',
    extraProducts: [
      ['prepared-dish-decoy', label, null, 9700, 0],
      ['exact-bottled-processed', label, 6, 3200],
      ['fresh-banana', '바나나', null, 9000, 1],
    ],
    labels: async () => [label],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: label,
        foodRef: { code: 'exact-bottled-processed' },
        nutritionSource: 'official_db',
      },
      { name: '바나나', foodRef: { code: 'fresh-banana' } },
    ]);
  } finally {
    fixture.close();
  }
});
