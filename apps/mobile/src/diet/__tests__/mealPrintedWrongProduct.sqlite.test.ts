import { manualMenuItem } from '../mealEdits';
import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const claimed = '서울우유요구르트';
const visible = '빙그레 바나나맛우유';
const rows = [
  ['unrelated-model-yogurt', claimed, 10, 13000],
  ['exact-visible-banana-milk', visible, 9, 7200],
] as const;

test.each([
  ['registration', visible],
  ['manual', '빙그레바나나맛우유'],
] as const)(
  '%s corrects a misidentified package through its own admitted photo',
  async (trigger, label) => {
    const fixture = await printedMeal(trigger, {
      reply: claimed,
      extraProducts: rows,
      labels: async () => [label],
    });
    try {
      await expect(fixture.run()).resolves.toMatchObject({
        outcomes: [{ status: 'found', added: 1, sentCount: 1 }],
      });
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: visible,
          nameSource: 'ai',
          foodRef: { code: 'exact-visible-banana-milk', kind: 'official_db' },
          nutritionSource: 'official_db',
          nutrientsPerServing: { energyKcal: 21.6 },
        },
      ]);
      expect(fixture.photo.requests).toHaveLength(1);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(label);
      expect(fixture.example).not.toHaveBeenCalled();
      await expect(fixture.run()).resolves.toMatchObject({
        outcomes: [{ status: 'found', added: 0 }],
      });
    } finally {
      fixture.close();
    }
  },
);

test('an unrelated exact package does not relabel a genuinely generic recognized item', async () => {
  const fixture = await printedMeal('manual', {
    reply: '바나나',
    extraProducts: [...rows, ['generic-fresh-banana', '바나나', null, 9000, 1]],
    labels: async () => [visible],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: '바나나', foodRef: { code: 'generic-fresh-banana' } },
    ]);
  } finally {
    fixture.close();
  }
});

test.each([
  ['absent OCR', [[]]],
  ['unresolved attribution across photos', [[], [visible]]],
  ['separate maker and product lines', [['빙그레', '바나나맛우유']]],
  ['multiple exact packages in the same photo', [[visible, '빙그레 크림빵']]],
] as const)(
  'keeps the original All lookup without using unproved package evidence: %s',
  async (_case, labels) => {
    const fixture = await printedMeal('registration', {
      reply: claimed,
      extraProducts: [
        ...rows,
        ['also-visible-cream-bun', '빙그레 크림빵', 9, 35000],
      ],
      photos: labels.length,
      groups: async ids => packageLabelGroupsFixture(ids, labels),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: claimed,
          foodRef: { kind: 'official_db', code: rows[0][0] },
          nutritionSource: 'official_db',
          nutrientsPerServing: { energyKcal: 39 },
          servingAmount: 30,
          servingUnit: 'g',
          portion: 1,
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('the verified title links the first All tie without treating either package size as a serving', async () => {
  const retailMilk = '빙그레 바나나맛 우유';
  const fixture = await printedMeal('registration', {
    reply: claimed,
    extraProducts: [
      [
        'catalog-milk-960',
        retailMilk,
        9,
        8700,
        2,
        '960ml',
        '200ml',
        undefined,
        undefined,
        null,
        16,
      ],
      [
        'catalog-milk-240',
        retailMilk,
        11,
        8700,
        2,
        '240ml',
        '200ml',
        undefined,
        undefined,
        null,
        16,
      ],
      [
        'catalog-milk-other-240',
        retailMilk,
        9,
        8700,
        2,
        '240ml',
        '200ml',
        undefined,
        undefined,
        null,
        16,
      ],
      ['catalog-yogurt-oem', claimed, 6, 5400],
      ['catalog-yogurt-maker', '서울우유 요구르트', 12, 6900],
    ],
    labels: async () => ['빙그레바나나맛우유'],
  });
  try {
    expect(
      (await searchPrintedFixtureFoods(fixture, retailMilk))[0],
    ).toMatchObject({
      food: { code: 'catalog-milk-960', foodWeight: '960ml' },
    });
    await fixture.run();
    const items = (await fixture.saved())?.meal.menuItems;
    expect(items).toMatchObject([
      {
        name: retailMilk,
        nameSource: 'ai',
        foodRef: { kind: 'official_db', code: 'catalog-milk-960' },
        nutritionSource: 'official_db',
        nutrientsPerServing: { energyKcal: 174 },
        servingAmount: 200,
        servingUnit: 'ml',
        portion: 1,
      },
    ]);
    expect(items?.[0]?.enteredQuantity).toBeUndefined();
  } finally {
    fixture.close();
  }
});
test('a group for another photo cannot replace the original All query or display', async () => {
  const fixture = await printedMeal('registration', {
    reply: claimed,
    extraProducts: rows,
    groups: async () => [
      { photoId: 'not-approved', complete: true, lines: [visible] },
    ],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: claimed,
        foodRef: { kind: 'official_db', code: rows[0][0] },
        nutrientsPerServing: { energyKcal: 39 },
      },
    ]);
  } finally {
    fixture.close();
  }
});

test('local correction does not rename or replace a manually entered menu', async () => {
  const manual = manualMenuItem(claimed);
  const fixture = await printedMeal('manual', {
    reply: claimed,
    extraProducts: rows,
    menu: [manual],
    labels: async () => [visible],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toEqual([manual]);
  } finally {
    fixture.close();
  }
});

test('an actual matching package is not replaced by a different package in the same image', async () => {
  const fixture = await printedMeal('registration', {
    reply: claimed,
    extraProducts: rows,
    labels: async () => [claimed, visible],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: claimed, foodRef: { code: 'unrelated-model-yogurt' } },
    ]);
  } finally {
    fixture.close();
  }
});
