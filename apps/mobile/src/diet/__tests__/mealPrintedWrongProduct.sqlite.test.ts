import { optionalNativeModule } from '../../native/requireNativeModule';
import { manualMenuItem } from '../mealEdits';
import { nativeMealMenuRecognitionPhotos } from '../mealMenuRecognitionPhotos';
import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

jest.mock('../../native/requireNativeModule', () => ({
  optionalNativeModule: jest.fn(),
}));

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
  'does not assign an unproved SKU when there is %s',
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
          foodRef: null,
          nutritionSource: null,
          nutrientsPerServing: { energyKcal: null },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('the verified retail title is saved without choosing between authoritative package sizes or manufacturer records', async () => {
  const retailMilk = '빙그레 바나나맛 우유';
  const fixture = await printedMeal('registration', {
    reply: claimed,
    extraProducts: [
      ['catalog-milk-960', retailMilk, 9, 8700, 2, '960ml', '200ml'],
      ['catalog-milk-240', retailMilk, 11, 8700, 2, '240ml', '200ml'],
      ['catalog-milk-other-240', retailMilk, 9, 8700, 2, '240ml', '200ml'],
      ['catalog-yogurt-oem', claimed, 6, 5400],
      ['catalog-yogurt-maker', '서울우유 요구르트', 12, 6900],
    ],
    labels: async () => ['빙그레바나나맛우유'],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: retailMilk,
        nameSource: 'ai',
        foodRef: null,
        nutritionSource: null,
        nutrientsPerServing: { energyKcal: null },
      },
    ]);
  } finally {
    fixture.close();
  }
});

test('the stock JS adapter obtains local proof for the actually approved photo through the native relay', async () => {
  const nativeRead = jest.fn(async (ids: readonly string[]) =>
    packageLabelGroupsFixture(ids, [[visible]]),
  );
  jest
    .mocked(optionalNativeModule)
    .mockReturnValue({ readCleanPackageLabelGroups: nativeRead });
  const fixture = await printedMeal('manual', {
    reply: claimed,
    extraProducts: rows,
    groups: async ids =>
      (await nativeMealMenuRecognitionPhotos.packageLabelGroups?.(ids)) ?? [],
  });
  try {
    await fixture.run();
    expect(nativeRead).toHaveBeenCalledWith([fixture.added.photos[0]!.id]);
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: visible, foodRef: { code: 'exact-visible-banana-milk' } },
    ]);
  } finally {
    jest.mocked(optionalNativeModule).mockReset();
    fixture.close();
  }
});

test('a group for another photo never supplies nutrition or a replacement title', async () => {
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
      { name: claimed, foodRef: null },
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

test.each(['manual', 'registration'] as const)(
  'retains the detected Korean title without nutrition when the native label proof is incomplete on %s',
  async trigger => {
    const nativeRead = jest.fn(async (ids: readonly string[]) => [
      { photoId: ids[0], complete: false, lines: [visible] },
    ]);
    jest
      .mocked(optionalNativeModule)
      .mockReturnValue({ readCleanPackageLabelGroups: nativeRead });
    const fixture = await printedMeal(trigger, {
      reply: claimed,
      extraProducts: rows,
      groups: async ids =>
        (await nativeMealMenuRecognitionPhotos.packageLabelGroups?.(ids)) ?? [],
    });
    try {
      await fixture.run();
      expect(nativeRead).toHaveBeenCalledWith([fixture.added.photos[0]!.id]);
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: claimed,
          foodRef: null,
          nutritionSource: null,
          portion: 1,
          servingLabel: '1인분',
          nutrientsPerServing: { energyKcal: null },
        },
      ]);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(visible);
    } finally {
      jest.mocked(optionalNativeModule).mockReset();
      fixture.close();
    }
  },
);
