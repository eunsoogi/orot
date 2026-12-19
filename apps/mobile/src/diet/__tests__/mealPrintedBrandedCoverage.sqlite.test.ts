import { emptyMealNutrients } from '@orot/domain';
import { createCustomFood } from '@orot/storage';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { optionalNativeModule } from '../../native/requireNativeModule';
import { nativeMealMenuRecognitionPhotos } from '../mealMenuRecognitionPhotos';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

jest.mock('../../native/requireNativeModule', () => ({
  optionalNativeModule: jest.fn(),
}));

const claimed = '서울우유요구르트';
const visible = '빙그레 바나나맛우유';
const generic = '바나나';
const rows = [
  ['fixture-other-brand-cooperative', claimed, 12, 13000],
  ['fixture-visible-milk', visible, 9, 7200],
  ['fixture-fresh-banana', generic, null, 9000, 1],
] as const;

type Coverage =
  | 'complete rival'
  | 'complete same'
  | 'observed omission'
  | 'omitted sibling'
  | 'empty'
  | 'read failure'
  | 'invalid photo receipt'
  | 'native rejection';

function nativeGroups(coverage: Coverage) {
  const readCleanPackageLabelGroups = jest.fn(
    async (ids: readonly string[]) => {
      if (coverage === 'native rejection')
        throw new Error('synthetic native failure');
      return ids.map((photoId, index) => {
        const complete =
          coverage !== 'observed omission' &&
          coverage !== 'read failure' &&
          !(coverage === 'omitted sibling' && index === 1);
        const label = coverage === 'complete same' ? claimed : visible;
        const lines =
          coverage === 'empty' || coverage === 'read failure' || index > 0
            ? []
            : [label];
        return {
          photoId:
            coverage === 'invalid photo receipt'
              ? 'unowned-fixture-photo'
              : photoId,
          complete,
          lines,
        };
      });
    },
  );
  jest
    .mocked(optionalNativeModule)
    .mockReturnValue({ readCleanPackageLabelGroups });
  return readCleanPackageLabelGroups;
}

test.each([
  ['manual', 'complete rival', 1],
  ['registration', 'complete rival', 1],
  ['manual', 'complete same', 1],
  ['registration', 'complete same', 2],
  ['manual', 'observed omission', 1],
  ['registration', 'observed omission', 1],
  ['registration', 'omitted sibling', 2],
  ['manual', 'empty', 1],
  ['registration', 'empty', 2],
  ['manual', 'read failure', 1],
  ['registration', 'invalid photo receipt', 1],
  ['manual', 'native rejection', 1],
] as const)(
  'multiple detections retain their independent All results despite optional photo outcomes (%s, %s, %i photos)',
  async (trigger, coverage, photos) => {
    const read = nativeGroups(coverage);
    const fixture = await printedMeal(trigger, {
      reply: claimed + '\n' + generic,
      extraProducts: rows,
      photos,
      groups: async ids =>
        (await nativeMealMenuRecognitionPhotos.packageLabelGroups?.(ids)) ?? [],
    });
    const branded = {
      name: claimed,
      foodRef: { kind: 'official_db', code: rows[0][0] },
      nutritionSource: 'official_db',
      nutrientsPerServing: { energyKcal: 39 },
      servingAmount: 30,
      servingUnit: 'g',
      portion: 1,
    };
    try {
      await fixture.run();
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(
        fixture.added.photos.map(photo => photo.id),
      );
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        branded,
        {
          name: generic,
          foodRef: { code: 'fixture-fresh-banana' },
          nutritionSource: 'official_db',
        },
      ]);
      expect(fixture.photo.requests).toHaveLength(1);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(visible);
    } finally {
      jest.mocked(optionalNativeModule).mockReset();
      fixture.close();
    }
  },
);

test('one fully observed product can still replace one unsupported recognized name', async () => {
  const read = nativeGroups('complete rival');
  const fixture = await printedMeal('manual', {
    reply: claimed,
    extraProducts: rows,
    groups: async ids =>
      (await nativeMealMenuRecognitionPhotos.packageLabelGroups?.(ids)) ?? [],
  });
  try {
    await fixture.run();
    expect(read).toHaveBeenCalledWith([fixture.added.photos[0]!.id]);
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: visible,
        foodRef: { code: 'fixture-visible-milk' },
        nutritionSource: 'official_db',
      },
    ]);
  } finally {
    jest.mocked(optionalNativeModule).mockReset();
    fixture.close();
  }
});

test.each([
  ['manual', false, false],
  ['registration', false, false],
  ['manual', true, false],
  ['registration', true, false],
  ['manual', true, true],
] as const)(
  'optional native read preserves only independently supported nutrition, including transient catalog failure (%s, failedFirst=%s, genericFirst=%s)',
  async (trigger, fail, genericFirst) => {
    // This is the stock JS adapter with a currently missing native bridge method.
    jest.mocked(optionalNativeModule).mockReturnValue({});
    const run = await printedMeal(trigger, {
      reply: genericFirst ? generic + '\n' + claimed : claimed + '\n' + generic,
      extraProducts: rows,
      failFirstReferenceSearch: fail,
      groups: async ids =>
        (await nativeMealMenuRecognitionPhotos.packageLabelGroups?.(ids)) ?? [],
    });
    try {
      if (fail && !genericFirst) {
        await createCustomFood(run.database, {
          id: 'private-unsafe-rival',
          name: claimed,
          servingLabel: '50 g',
          servingAmount: 50,
          servingUnit: 'g',
          nutrients: { ...emptyMealNutrients(), energyKcal: 81 },
          source: 'user_custom',
          estimatedBy: null,
          lastUsedAt: null,
          createdAt: '2099-01-01T00:00:00.000Z',
          updatedAt: '2099-01-01T00:00:00.000Z',
        });
      }
      await run.run();
      const actual = (await run.saved())!.meal.menuItems;
      // Only the failed per-name All read stays unlinked, including when an
      // exact private food with that name exists. Other detections still link.
      expect(actual.find(i => i.name === claimed)).toMatchObject({
        name: claimed,
        foodRef: fail && !genericFirst ? null : { code: rows[0][0] },
        nutrientsPerServing: { energyKcal: fail && !genericFirst ? null : 39 },
      });
      expect(actual.find(i => i.name === generic)).toMatchObject({
        name: generic,
        foodRef: fail && genericFirst ? null : { code: rows[2][0] },
        nutrientsPerServing: { energyKcal: fail && genericFirst ? null : 90 },
      });
      expect(actual.every(item => item.enteredQuantity === undefined)).toBe(
        true,
      );
      expect(actual.map(i => mealFoodPortionLabel(i))).toEqual([
        '1인분',
        '1인분',
      ]);
    } finally {
      jest.mocked(optionalNativeModule).mockReset();
      run.close();
    }
  },
);

test.each(['manual', 'registration'] as const)(
  'a transient first catalog read on a mixed batch cannot allow a stale OEM claimant after visible evidence is marked incomplete on %s',
  async trigger => {
    const read = nativeGroups('observed omission');
    const run = await printedMeal(trigger, {
      reply: claimed + '\n' + generic,
      extraProducts: rows,
      failFirstReferenceSearch: true,
      groups: async ids =>
        (await nativeMealMenuRecognitionPhotos.packageLabelGroups?.(ids)) ?? [],
    });
    try {
      await run.run();
      expect(read).toHaveBeenCalledWith([run.added.photos[0]!.id]);
      const actual = (await run.saved())!.meal.menuItems;
      expect(actual).toMatchObject([
        {
          name: claimed,
          foodRef: null,
          nutritionSource: null,
          nutrientsPerServing: { energyKcal: null },
        },
        {
          name: generic,
          foodRef: { code: 'fixture-fresh-banana' },
          nutritionSource: 'official_db',
        },
      ]);
      expect(actual.map(i => mealFoodPortionLabel(i))).toEqual([
        '1인분',
        '1인분',
      ]);
    } finally {
      jest.mocked(optionalNativeModule).mockReset();
      run.close();
    }
  },
);
