import type { MealPhotoPackageLabelGroup } from '../mealPhotoPackageEvidence';

export function packageLabelGroupsFixture(
  ids: readonly string[],
  linesByPhoto: readonly (readonly string[])[],
): readonly MealPhotoPackageLabelGroup[] {
  return ids.map((photoId, index) => ({
    photoId,
    lines: linesByPhoto[index] ?? [],
    complete: true,
  }));
}
