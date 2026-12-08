import {
  emptyMealNutrients,
  newMealFromPhotos,
  type MealMenuItem,
  type MealPhoto,
} from '@orot/domain';

/** Synthetic meal fixtures only. Hashes and library identifiers are made up. */
export const createdAt = '2026-12-07T06:00:00.000Z';

export const hash = (digit: string) => `sha256:${digit.repeat(64)}`;

let counter = 0;
export function photoId() {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

export function photo(
  mealId: string,
  order: number,
  contentHash: string,
  overrides: Partial<MealPhoto> = {},
): MealPhoto {
  return {
    id: photoId(),
    mealId,
    order,
    capturedAt: '2026-12-07T03:34:10.000Z',
    utcOffsetMinutes: 540,
    timeSource: 'exif',
    contentHash,
    assetLocalId: null,
    width: 2048,
    height: 1536,
    ...overrides,
  };
}

export function mealWith(id: string, photos: MealPhoto[]) {
  return newMealFromPhotos(id, photos, createdAt);
}

export const food = (overrides: Partial<MealMenuItem> = {}): MealMenuItem => ({
  name: '김치찌개',
  nameSource: 'manual',
  nutritionSource: 'user_custom',
  foodRef: null,
  servingLabel: '1인분',
  servingAmount: null,
  servingUnit: null,
  nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 300 },
  portion: 1,
  shareTotal: null,
  sharePeople: null,
  ...overrides,
});
