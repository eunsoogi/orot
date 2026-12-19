import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { printedFoodClass } from './mealMenuCatalogPrintedClass';
import type { PrintedMealCatalogEvidence } from './mealMenuCatalogPrintedEvidence';
import {
  exactPrintedIdentities,
  printedLabelKey,
  printedLabelWords,
  printedManufacturer,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { namedPackageLabel } from './mealMenuCatalogPrintedPackageLookup';
import { distance } from './mealMenuCatalogSimilarity';
import { conflictsObservedMealProductSigns } from './mealMenuObservedTitle';
import { packageTitleMatches } from './mealPackageSearchIdentity';

type Title = { readonly query: string; readonly display: string };

function closePrintedSpelling(wanted: string, offered: string) {
  return (
    /^[\p{L}]+$/u.test(wanted) &&
    /^[\p{L}]+$/u.test(offered) &&
    wanted.length >= 4 &&
    wanted.length === offered.length &&
    wanted !== offered &&
    wanted.slice(0, 2) === offered.slice(0, 2) &&
    distance(wanted, offered) <= 2
  );
}

/** Bind one literal spelling correction, not an inferred flavor, rank
 * threshold or rewrite of the structured manufacturer. */
function alignedTitle(request: string, row: NutritionReferenceFood) {
  const input = printedFoodClass({ ...row, name: request }).words;
  const offered = printedFoodClass(row).words;
  if (!input.length || input.length > offered.length) return;
  let changes = 0;
  for (const [index, word] of input.entries()) {
    const actual = offered[index]!;
    if (word === actual) continue;
    if (!closePrintedSpelling(word, actual) || ++changes > 1) return;
  }
  return changes;
}

function oneOwnedPrint(
  evidence: PrintedMealCatalogEvidence | undefined,
  current: () => boolean,
) {
  if (!evidence || evidence.signal?.aborted || !current()) return;
  const { admittedPhotoIds: ids, groups } = evidence;
  const group = groups[0];
  return ids?.length === 1 &&
    groups.length === 1 &&
    group?.complete &&
    ids[0] === group.photoId
    ? group
    : undefined;
}

/** A full, observed and catalog-backed title can correct one misspelling
 * even when its printed package amount matches no catalog SKU. Amount and
 * selection stay with the shared All lookup, not this evidence pass. */
export async function ownedPrintedSpellingTitle(
  name: string,
  otherNames: readonly string[],
  evidence: PrintedMealCatalogEvidence | undefined,
  search: SearchPrintedProduct,
  current: () => boolean,
): Promise<Title | undefined> {
  const group = oneOwnedPrint(evidence, current);
  if (!group) return;
  const terms = printedLabelWords(name).map(printedLabelKey);
  const titleKey = printedLabelKey(name);
  const titles = new Map<string, Title>();
  const checked = new Set<string>();
  for (const line of group.lines) {
    const shown = withoutPrintedPackageWeight(line).trim();
    const key = printedLabelKey(shown);
    if (!current() || evidence?.signal?.aborted) return;
    if (
      checked.has(key) ||
      (!key.endsWith(titleKey) &&
        !printedLabelWords(shown).some(word =>
          terms.some(term => closePrintedSpelling(term, printedLabelKey(word))),
        ))
    )
      continue;
    checked.add(key);
    const found = await exactPrintedIdentities(shown, search, current);
    if (!current() || evidence?.signal?.aborted) return;
    for (const row of found?.matches.values() ?? []) {
      if (!namedPackageLabel(shown, row)) continue;
      // A complete exact title already corroborates the requested product.
      // Another nearby print in the same photo is not a spelling correction.
      if (packageTitleMatches(name, row)) return;
      if (
        alignedTitle(name, row) !== 1 ||
        otherNames.some(value => alignedTitle(value, row) !== undefined) ||
        conflictsObservedMealProductSigns(
          name,
          row.name,
          printedManufacturer(row.manufacturer),
        )
      )
        continue;
      const display = withoutPrintedPackageWeight(row.name).trim();
      titles.set(JSON.stringify([key, printedLabelKey(display)]), {
        query: shown,
        display,
      });
      if (titles.size > 1) return;
    }
  }
  return titles.values().next().value;
}
