import {
  NUTRITION_REFERENCE_NUTRIENT_KEYS,
  type NutritionReferenceFood,
} from '../nutritionReference/nutritionReferenceSearch';
import {
  ambiguousProductBrand,
  matchesExplicitNutritionVariant,
  mealProductFamilyKey,
  mealProductKey,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import {
  exactPrintedIdentities,
  mostSimilarCompatiblePrintedProduct,
  printedLabelKey as labelKey,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import { isGenericPackagedSnack } from './mealSnackCatalogIdentity';
import { isUnverifiedPackageLink } from './mealMenuCatalogVerifySinglePhoto';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';

export type PrintedMealCatalogEvidence = {
  readonly groups: readonly MealPhotoPackageLabelGroup[];
  readonly admittedPhotoIds?: readonly string[];
  readonly withhold: (nameKey: string, scope?: 'package-only') => void;
  readonly deferredPackageChecks?: ReadonlySet<string>;
};
/** Inspect all admitted photos before consulting the catalog. Never assemble
 * separate printed lines into an apparent product or treat incomplete OCR as
 * evidence that only the first inspected label existed. */
type PrintedLabel = {
  readonly label: string;
  readonly refines: boolean;
  readonly measured?: true;
};

export function printedLabelForFood(
  anchor: string,
  groups: readonly MealPhotoPackageLabelGroup[],
): PrintedLabel | 'ambiguous' | undefined {
  const labels = new Map<string, PrintedLabel>();
  let exact: string | undefined;
  for (const group of groups) {
    for (const line of group.lines) {
      const key = labelKey(line);
      const direct = key.length > anchor.length && key.endsWith(anchor);
      const head = labelKey(withoutPrintedPackageWeight(line));
      const kindWithPrintedSize = key !== head && head.endsWith(anchor);
      if (key === anchor) exact ??= line;
      else if (direct || kindWithPrintedSize)
        labels.set(key, {
          label: line,
          refines: direct,
          ...(kindWithPrintedSize ? { measured: true } : {}),
        });
    }
  }
  if (!labels.size && !exact) return;
  if (labels.size > 1 || groups.some(group => !group.complete))
    return 'ambiguous';
  if (!labels.size && exact) {
    // An OCR echo does not itself prove a product. It still requires checking
    // distinct exact official SKUs before ordinary ranking can select one.
    return { label: exact, refines: false };
  }
  return labels.values().next().value;
}

/** Resolve a detached model-only maker claim against a bounded exact bare
 * title. Return the actual eligible reference, never permission to make an
 * ordinary fuzzy search ignore the claim. */
export async function resolveDetachedModelBrand(
  name: string,
  hint: string,
  evidence: PrintedMealCatalogEvidence,
  search: SearchPrintedProduct,
  current: () => boolean,
): Promise<NutritionReferenceFood | 'ambiguous' | undefined> {
  const [requested, brand] = hint.split(productLabelHintSeparator);
  if (!current() || !requested || !brand || brand === ambiguousProductBrand)
    return;
  const maker = mealProductKey(brand);
  const modelTitle = mealProductKey(name);
  if (
    maker.length < 2 ||
    modelTitle.length < 2 ||
    modelTitle.includes(maker) ||
    modelTitle !== mealProductKey(requested)
  )
    return;
  const { groups, admittedPhotoIds } = evidence;
  if (
    !groups.length ||
    groups.length !== admittedPhotoIds?.length ||
    groups.some(
      (group, index) =>
        !group.complete || group.photoId !== admittedPhotoIds[index],
    )
  )
    return;
  const lines = groups.flatMap(group => group.lines);
  if (!lines.length) return;

  const family = mealProductFamilyKey(name);
  const hasQualification = lines.some(line => {
    const key = mealProductKey(line);
    if (key === modelTitle) return false;
    const form = mealProductFamilyKey(withoutPrintedPackageWeight(line));
    return key.includes(maker) || (family.length >= 2 && form.includes(family));
  });
  if (hasQualification) return;
  const bare = await exactPrintedIdentities(name, search, current);
  if (!current()) return;
  if (!bare?.complete) return 'ambiguous';

  const rows = [...bare.matches.values()];
  if (rows.some(food => isUnverifiedPackageLink(food, [name]))) return;

  const title = labelKey(name);
  const genericSnack = isGenericPackagedSnack(name);
  let high = 0;
  const best: NutritionReferenceFood[] = [];
  for (const food of rows) {
    if (
      labelKey(food.name) !== title ||
      (genericSnack && food.manufacturer !== null) ||
      !matchesExplicitNutritionVariant(name, food)
    )
      continue;
    const score = catalogSimilarity(name, food);
    if (!score || score < high) continue;
    if (score > high) {
      high = score;
      best.length = 0;
    }
    best.push(food);
  }
  const [first, ...tied] = best;
  if (!first) return 'ambiguous';
  if (!tied.length) return first;
  // Matching package measures alone cannot choose which maker's nutrients
  // to save. Compare the full source basis before rounding the saved serving.
  if (
    tied.some(food =>
      NUTRITION_REFERENCE_NUTRIENT_KEYS.some(
        key => food.nutrients[key] !== first.nutrients[key],
      ),
    )
  )
    return 'ambiguous';
  return mostSimilarCompatiblePrintedProduct(name, best) ?? 'ambiguous';
}
