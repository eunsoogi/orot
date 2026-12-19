import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  exactPrintedIdentities,
  printedLabelKey,
  printedPackageMeasure,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import {
  exactMeasuredPrintedPackage,
  namedPackageLabel,
  printedPackageCandidate,
} from './mealMenuCatalogPrintedPackageLookup';
import { mealProductKey } from './mealMenuCatalogLabel';
import {
  conflictsPrintedProductSigns,
  samePrintedReferenceFacts,
} from './mealMenuCatalogPrintedNutrition';
import { literalRetailForm } from './mealMenuRetailIdentity';
import {
  isSnackCategory,
  mealSnackCatalogScore,
  snackName,
} from './mealSnackCatalogIdentity';

/** Only one detected item can own this specific spelling-family evidence. */
export function canonicalSnackSpellingMatch(
  name: string,
  detected: readonly string[],
) {
  const family = snackName(name)?.family;
  if (!family || snackName(name, false) || !detected.includes(name)) return;
  if (
    detected.some(
      other =>
        other !== name &&
        (snackName(other)?.family === family ||
          isSnackCategory(family, mealProductKey(other))),
    )
  )
    return;

  return (label: string) => {
    const words = label.normalize('NFKC').trim().split(/\s+/u);
    return words.some(
      (_, index) =>
        snackName(words.slice(index).join(' '), false)?.family === family,
    );
  };
}

type ObservedSnackLabel = {
  readonly label: string;
  readonly title: string;
  readonly amount?: string;
};

function comparablePackageAmount(value: string) {
  const matched = /^(\d+(?:[.,]\d+)?)(kg|그램|g|밀리리터|ml|l)$/u.exec(value);
  if (!matched) return;
  const unit = matched[2];
  const [whole, fraction = ''] = matched[1]!.split(/[.,]/u);
  const digits = (whole + fraction).replace(/^0+/u, '');
  if (!digits) return;
  const significant = digits.replace(/0+$/u, '');
  const scale =
    (unit === 'kg' || unit === 'l' ? 3 : 0) -
    fraction.length +
    digits.length -
    significant.length;
  return {
    dimension:
      unit === 'kg' || unit === '그램' || unit === 'g' ? 'mass' : 'volume',
    size: significant + ':' + scale,
  };
}

function conflictsWithObservedAmount(
  measured: ObservedSnackLabel & { amount: string },
  other: ObservedSnackLabel,
) {
  if (
    !other.amount ||
    printedLabelKey(measured.title) !== printedLabelKey(other.title) ||
    conflictsPrintedProductSigns(measured.title, other.title)
  )
    return false;
  const a = comparablePackageAmount(measured.amount);
  const b = comparablePackageAmount(other.amount);
  return Boolean(a && b && a.dimension === b.dimension && a.size !== b.size);
}

function supportedSnackVariant(
  label: string,
  matches: Iterable<NutritionReferenceFood>,
) {
  const variants = new Set<string>();
  for (const food of matches) {
    if (!namedPackageLabel(label, food)) continue;
    const title = withoutPrintedPackageWeight(food.name);
    const snack = snackName(title, false);
    const comparable = printedPackageCandidate(food, true).comparable;
    if (
      snack &&
      !literalRetailForm(title) &&
      (mealSnackCatalogScore(title, title, undefined, comparable) ?? 0) > 0
    )
      variants.add(snack.variant);
  }
  return variants.size === 1 ? variants.values().next().value : undefined;
}

/** A current, exact measured SKU can be contradicted by another physical
 * amount on its very same printed title even if the other size is unindexed.
 * Different titles must instead each establish a known official variant. */
async function hasObservedSnackConflict(
  labels: readonly ObservedSnackLabel[],
  search: SearchPrintedProduct,
  current: () => boolean,
) {
  const anchored = new Set<string>();
  const exactVariants = new Set<string>();
  for (const item of labels) {
    if (!current()) return false;
    const { amount } = item;
    if (!amount) continue;
    const exact = await exactMeasuredPrintedPackage(
      item.label,
      search,
      current,
    );
    if (!current()) return false;
    const variant = supportedSnackVariant(
      item.label,
      exact?.matches.values() ?? [],
    );
    if (variant === undefined) continue;
    if (
      labels.some(other =>
        conflictsWithObservedAmount({ ...item, amount }, other),
      )
    )
      return true;
    anchored.add(item.title);
    exactVariants.add(variant);
    if (exactVariants.size > 1) return true;
  }
  if (exactVariants.size !== 1) return false;
  const checked = new Set(anchored);
  for (const item of labels) {
    if (!current()) return false;
    if (checked.has(item.title)) continue;
    checked.add(item.title);
    const exact = await exactPrintedIdentities(item.title, search, current);
    if (!current()) return false;
    if (!exact?.complete) continue;
    const variant = supportedSnackVariant(item.title, exact.matches.values());
    if (variant !== undefined && !exactVariants.has(variant)) return true;
  }
  return false;
}

/** Spelling aliases narrow only the recognized family. The existing exact
 * same-package read still supplies the producer, variant and serving source. */
export async function measuredSnackSpellingCorrection({
  recognized,
  request,
  producer,
  lines,
  sameFamily,
  search,
  current,
}: {
  recognized: string;
  request: string;
  producer: string | undefined;
  lines: readonly string[];
  sameFamily: (title: string) => boolean;
  search: SearchPrintedProduct;
  current: () => boolean;
}): Promise<
  | { name: string; sku: NutritionReferenceFood; literal: true }
  | 'withhold'
  | undefined
> {
  if (!current()) return;
  const titles = new Set<string>();
  const measured = new Map<string, string>();
  const sameFamilyLabels: ObservedSnackLabel[] = [];
  for (const label of lines) {
    const measure = printedPackageMeasure(label);
    const title = measure?.title ?? label;
    if (!sameFamily(title)) continue;
    const key = printedLabelKey(title);
    titles.add(key);
    sameFamilyLabels.push({ label, title, amount: measure?.amount });
    if (measure) measured.set(key + ' ' + measure.amount, label);
  }
  if (!measured.size) return;
  if (titles.size !== 1 || measured.size !== 1) {
    const conflict = await hasObservedSnackConflict(
      sameFamilyLabels,
      search,
      current,
    );
    return current() && conflict ? 'withhold' : undefined;
  }

  const label = measured.values().next().value!;
  const exact = await exactMeasuredPrintedPackage(label, search, current);
  if (!current()) return;
  // Missing measured authority leaves independent ordinary ranking intact.
  const shown = [...(exact?.matches.values() ?? [])].filter(food =>
    namedPackageLabel(label, food),
  );
  if (!shown.length) return;
  // Rank only the maker-bearing exact measured cohort, using the same snack
  // score as ordinary recognition. Equivalent source facts have a stable code
  // tie-break; neither a generic brand penalty nor row order decides this.
  const eligible = shown
    .map(food => ({
      food,
      score:
        mealSnackCatalogScore(
          recognized,
          request,
          producer,
          printedPackageCandidate(food, true).comparable,
        ) ?? 0,
    }))
    .filter(option => option.score > 0);
  const highest = Math.max(0, ...eligible.map(option => option.score));
  const best = eligible
    .filter(option => option.score === highest)
    .map(option => option.food);
  const sku = best.reduce<NutritionReferenceFood | undefined>(
    (first, food) => (!first || food.code < first.code ? food : first),
    undefined,
  );
  if (!sku || best.some(food => !samePrintedReferenceFacts(food, sku)))
    return 'withhold';
  return { name: withoutPrintedPackageWeight(sku.name), sku, literal: true };
}
