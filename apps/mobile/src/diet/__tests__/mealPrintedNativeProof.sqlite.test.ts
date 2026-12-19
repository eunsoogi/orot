import { optionalNativeModule } from '../../native/requireNativeModule';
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

test.each(['manual', 'registration'] as const)(
  'incomplete native proof cannot displace the original All result on %s',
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
          foodRef: { kind: 'official_db', code: rows[0][0] },
          nutritionSource: 'official_db',
          portion: 1,
          servingAmount: 30,
          servingUnit: 'g',
          nutrientsPerServing: { energyKcal: 39 },
        },
      ]);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(visible);
    } finally {
      jest.mocked(optionalNativeModule).mockReset();
      fixture.close();
    }
  },
);
