/** The most photos one request carries. A meal has no such limit: its photos go out in
 * consecutive requests. */
export const MEAL_MENU_RECOGNITION_PHOTO_LIMIT = 3;
const maxPackageLinesPerPhoto = 8;
const maxPackageLineLength = 60;

export type MealPhotoPackageLabelGroup = {
  readonly photoId: string;
  readonly lines: readonly string[];
  readonly complete: boolean;
};

/** Do not silently trim a group or accept evidence for another photo. An
 * unrecognized bridge reply is no package proof, never proof of uniqueness. */
export function decodeMealPhotoPackageEvidence(
  ids: readonly string[],
  value: unknown,
): readonly MealPhotoPackageLabelGroup[] | undefined {
  if (
    !ids.length ||
    ids.length > MEAL_MENU_RECOGNITION_PHOTO_LIMIT ||
    new Set(ids).size !== ids.length ||
    !Array.isArray(value) ||
    value.length !== ids.length
  )
    return;
  const evidence: MealPhotoPackageLabelGroup[] = [];
  for (const [index, group] of value.entries()) {
    if (
      !group ||
      group.photoId !== ids[index] ||
      typeof group.complete !== 'boolean' ||
      !Array.isArray(group.lines) ||
      group.lines.length > maxPackageLinesPerPhoto
    )
      return;
    const lines: string[] = [];
    for (const line of group.lines) {
      if (
        typeof line !== 'string' ||
        !line.trim() ||
        line.length > maxPackageLineLength ||
        [...line].some(character => character.charCodeAt(0) < 32)
      )
        return;
      lines.push(line);
    }
    evidence.push({ photoId: group.photoId, lines, complete: group.complete });
  }
  return evidence;
}
