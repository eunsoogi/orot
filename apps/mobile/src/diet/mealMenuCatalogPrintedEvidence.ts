import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { printedFoodClass } from './mealMenuCatalogPrintedClass';
import { namedPackageLabel } from './mealMenuCatalogPrintedPackageLookup';
import {
  printedRetailTitleKey,
  samePrintedNutrientValues,
} from './mealMenuCatalogPrintedNutrition';
import { printedPackageQuantityKey } from './mealMenuRetailIdentity';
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
  printedPackageMeasure,
  printedLabelWords,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import { isGenericPackagedSnack } from './mealSnackCatalogIdentity';
import { isUnverifiedPackageLink } from './mealMenuCatalogVerifySinglePhoto';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';

export type DeferredPackageCheck = 'package-only' | 'bare-identity';

export type PrintedMealCatalogEvidence = {
  readonly groups: readonly MealPhotoPackageLabelGroup[];
  readonly admittedPhotoIds?: readonly string[];
  readonly signal?: AbortSignal;
  readonly withhold: (nameKey: string, scope?: DeferredPackageCheck) => void;
  readonly withholdDishTie?: (nameKey: string) => void;
  readonly deferredPackageChecks?: ReadonlyMap<string, DeferredPackageCheck>;
};
/** Inspect all admitted photos before consulting the catalog. Never assemble
 * separate printed lines into an apparent product or treat incomplete OCR as
 * evidence that only the first inspected label existed. */
type PrintedLabel = {
  readonly label: string;
  readonly refines: boolean;
  readonly measured?: true;
};

/** For the equal-rank package query only, repeated same-title capacities
 * are one observation. Preserve all literal product marks and qualifiers. */
function measuredTieLabelKey(line: string, rawKey: string) {
  const measured = printedPackageMeasure(line);
  const key = measured && printedPackageQuantityKey(measured.amount);
  return measured && key
    ? JSON.stringify([printedRetailTitleKey(measured.title), key])
    : rawKey;
}

export function printedLabelForFood(
  anchor: string,
  groups: readonly MealPhotoPackageLabelGroup[],
  options?: { readonly equivalentMeasuredTie: true },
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
        labels.set(
          options?.equivalentMeasuredTie ? measuredTieLabelKey(line, key) : key,
          {
            label: line,
            refines: direct,
            ...(kindWithPrintedSize ? { measured: true } : {}),
          },
        );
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

/** An exact bare echo cannot resolve multiple observed-in-catalog retail
 * titles. This only denies an invented reference; separate OCR lines never
 * qualify a maker or create a replacement title. */
export async function barePrintFallback(
  best: NutritionReferenceFood | undefined,
  label: string,
  evidence: PrintedMealCatalogEvidence,
  search: SearchPrintedProduct,
  current: () => boolean,
): Promise<'bare-identity' | undefined> {
  if (
    (!best || best.manufacturer !== null) &&
    (await ambiguousBarePrintedPackage(label, evidence, search, current))
  )
    return 'bare-identity';
}

async function ambiguousBarePrintedPackage(
  label: string,
  evidence: PrintedMealCatalogEvidence,
  search: SearchPrintedProduct,
  current: () => boolean,
): Promise<boolean> {
  const { groups, admittedPhotoIds } = evidence;
  if (
    !admittedPhotoIds?.length ||
    groups.length !== admittedPhotoIds.length ||
    groups.some(
      (photo, i) => !photo.complete || photo.photoId !== admittedPhotoIds[i],
    ) ||
    !current()
  )
    return false;
  const core = labelKey(label);
  const anchorPhotos = groups.filter(photo =>
    photo.lines.some(line => labelKey(line) === core),
  );
  if (!anchorPhotos.length) return false;
  const rows = await search(label.normalize('NFKC').trim()).catch(
    () => undefined,
  );
  if (!rows || !current()) return false;
  const titles = new Set<string>();
  const lines = anchorPhotos.flatMap(photo =>
    photo.lines.map(line => printedLabelWords(line).map(labelKey)),
  );
  let modifierSeen = false;
  for (const row of rows) {
    if (row.kind !== 'processed' || !namedPackageLabel(row.name, row)) continue;
    const { words } = printedFoodClass(row);
    if (words.join('') === core) {
      titles.add(labelKey(withoutPrintedPackageWeight(row.name)));
      if (titles.size > 1) return true;
    } else if (!modifierSeen) {
      // A separate modifier can veto a default match, but cannot establish
      // which package bears it. Require the whole literal catalog modifier
      // at a word boundary and a catalog row for the bare title as well.
      const suffixStart = words.findIndex(
        (_, i) => words.slice(i).join('') === core,
      );
      const modifier = suffixStart > 0 && words.slice(0, suffixStart);
      modifierSeen = Boolean(
        modifier &&
        lines.some(line =>
          line.some((_, start) =>
            modifier.every((word, i) => line[start + i] === word),
          ),
        ),
      );
    }
  }
  return titles.size > 0 && modifierSeen;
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
  if (tied.some(food => !samePrintedNutrientValues(food, first)))
    return 'ambiguous';
  return mostSimilarCompatiblePrintedProduct(name, best) ?? 'ambiguous';
}
