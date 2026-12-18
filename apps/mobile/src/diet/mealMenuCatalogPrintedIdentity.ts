import { foodSearchName } from '../nutritionReference/foodSearchName';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import {
  comparablePrintedLabelField as comparableLabelField,
  samePrintedNutrientValues,
  samePrintedServingMeasures,
} from './mealMenuCatalogPrintedNutrition';

export type SearchPrintedProduct = (
  query: string,
  manufacturer?: string,
) => Promise<readonly NutritionReferenceFood[]>;
const packageAmount = /\s*\d+(?:[.,]\d+)?\s*(?:ml|kg|g|l|밀리리터|그램)\s*$/iu;

/** Interpret only a complete trailing package measure or a group containing
 * nothing else. A bracketed flavor/variant is still part of the title. */
export function printedPackageMeasure(line: string) {
  const normalized = line.normalize('NFKC');
  const group = /\s*\(([^()]*)\)\s*$/u.exec(normalized);
  const measured = packageAmount.exec(group ? group[1]! : normalized);
  if (!measured || (group && measured[0].trim() !== group[1]!.trim()))
    return undefined;
  return {
    title: normalized.slice(0, group?.index ?? measured.index),
    amount: comparableLabelField(measured[0]),
  };
}
export const withoutPrintedPackageWeight = (line: string) =>
  printedPackageMeasure(line)?.title ?? line.normalize('NFKC');

export function matchesPrintedPackageAmount(
  label: string,
  food: NutritionReferenceFood,
): boolean {
  const measure = printedPackageMeasure(label);
  if (!measure) return true;
  const weight = comparableLabelField(food.foodWeight);
  return (
    measure.amount === (weight ?? printedPackageMeasure(food.name)?.amount)
  );
}

// Parenthesized flavor words can be part of the official printed name.
export const printedLabelWords = (line: string) =>
  line.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
export const printedLabelKey = (line: string) =>
  foodSearchName(printedLabelWords(line).join(' '));

export const printedManufacturer = (name: string | null) =>
  name
    ?.normalize('NFKC')
    .trim()
    .replace(/^(?:\(주\)|주식회사|유한회사)\s*/u, '')
    .replace(/\s*(?:\(주\)|주식회사|유한회사)$/u, '');

// These keys only explain words in a title already found by exact lookup.
// They are not manufacturer aliases or a basis for finding a new SKU.
export function printedManufacturerTitleKeys(manufacturer: string | null) {
  const registered = printedManufacturer(manufacturer) ?? '';
  const legal = printedLabelKey(registered);
  if (legal.length < 2) return [];
  const stem = printedLabelKey(
    registered.replace(/\s*협동조합(?:\s+[\p{L}\p{N}]+공장)?$/u, ''),
  );
  return stem !== legal && stem.length >= 3 ? [legal, stem] : [legal];
}

export function matchesExactPrintedLabel(
  food: NutritionReferenceFood,
  shown: string,
) {
  const name = printedLabelKey(food.name);
  const manufacturer = printedManufacturer(food.manufacturer);
  return (
    food.kind === 'processed' &&
    (name === shown ||
      Boolean(manufacturer && printedLabelKey(manufacturer) + name === shown))
  );
}
export const printedFoodIdentity = (food: NutritionReferenceFood) =>
  JSON.stringify([
    food.dataVersion,
    food.code,
    food.name,
    food.manufacturer,
    food.sourceName,
    food.servingReference,
    food.foodWeight,
    food.nutrientBasis,
    food.nutrients,
  ]);

/** Rank qualifying exact references, then check agreement only at the top. */
export function mostSimilarCompatiblePrintedProduct(
  recognized: string,
  foods: readonly NutritionReferenceFood[],
  printedLabel = recognized,
  authority?: 'verified-package' | 'verified-maker-title' | 'explicit-maker',
): NutritionReferenceFood | undefined {
  const first = foods[0];
  if (!first) return;
  const corroborated =
    authority === 'verified-maker-title' || authority === 'explicit-maker';
  const title = comparableLabelField(first.name);
  const makers = new Set<string>();
  let best: NutritionReferenceFood | undefined;
  let bestScore = 0;
  let conflictingReferences = false;
  for (const food of foods) {
    const maker = printedLabelKey(printedManufacturer(food.manufacturer) ?? '');
    if (
      !maker ||
      food.dataVersion !== first.dataVersion ||
      (!corroborated && comparableLabelField(food.name) !== title)
    )
      return;
    makers.add(maker);
    if (!matchesPrintedPackageAmount(printedLabel, food)) continue;
    // A proven current maker need not incur a veto from its legal title spelling.
    const score =
      catalogSimilarity(recognized, food) ||
      (authority === 'explicit-maker'
        ? catalogSimilarity(recognized, { ...food, manufacturer: null })
        : 0);
    if (score > bestScore) {
      best = food;
      bestScore = score;
      conflictingReferences = false;
    } else if (
      score === bestScore &&
      best &&
      (!samePrintedServingMeasures(food, best) ||
        (authority !== undefined && !samePrintedNutrientValues(food, best)))
    ) {
      conflictingReferences = true;
    }
  }
  const eligibleMakers = corroborated || makers.size > 1;
  return eligibleMakers && !conflictingReferences ? best : undefined;
}
/** Deduplicate the bounded local queries within this one completed photo
 * request only. No labels or results are persisted or used by another run. */
export function sharePrintedCatalogReads(
  search: SearchPrintedProduct,
): SearchPrintedProduct {
  const reads = new Map<string, ReturnType<SearchPrintedProduct>>();
  return (query, manufacturer) => {
    const key = JSON.stringify([query, manufacturer]);
    let pending = reads.get(key);
    if (!pending) {
      pending = Promise.resolve().then(() => search(query, manufacturer));
      reads.set(key, pending);
    }
    return pending;
  };
}
// Grammatical postfixes, not a vocabulary of flavors. Keep these words in
// the full official identity; ignore them only for form or index candidates.
const flavorPostfix =
  /(?:\s*\([^()]*[맛향]\s*\)|\s+[\p{L}\p{N}]+\s*[맛향])\s*$/u;
export const printedTitleHead = (label: string) =>
  withoutPrintedPackageWeight(label).replace(flavorPostfix, '').trimEnd();
function compactPostfixHead(shown: string, knownForms: readonly string[]) {
  const heads = new Set<string>();
  for (const form of knownForms) {
    const offset = shown.lastIndexOf(form);
    if (offset < 0) continue;
    const end = offset + form.length;
    if (/^[\p{L}\p{N}]+[맛향]$/u.test(shown.slice(end)))
      heads.add(shown.slice(0, end));
  }
  return heads.size === 1 ? heads.values().next().value : undefined;
}

/** Only an exact printed title or exact catalog maker + title establishes
 * evidence about a currently available official product. Not a fuzzy match. */
export async function exactPrintedIdentities(
  label: string,
  search: SearchPrintedProduct,
  current: () => boolean,
  minimumQueryLength = 2,
  qualifiedManufacturer?: string,
  knownForms: readonly string[] = [],
) {
  const shown = printedLabelKey(label);
  const visible = label.normalize('NFKC').trim();
  const parts = [...visible.matchAll(/[\p{L}\p{N}]+/gu)];
  const probes = new Map<string, { query: string; maker?: string }>();
  const addProbe = (query: string, maker?: string) => {
    const searchable = foodSearchName(query);
    if (
      searchable.length < 2 ||
      printedLabelKey(query).length < minimumQueryLength
    )
      return;
    const key = JSON.stringify([searchable, foodSearchName(maker ?? '')]);
    if (!probes.has(key)) probes.set(key, { query, maker });
  };
  for (const count of [0, 1, 2]) {
    if (!parts[count]) continue;
    const maker =
      parts
        .slice(0, count)
        .map(part => part[0])
        .join(' ') || undefined;
    // The bundled index ignores brackets. Also query the literal indexed
    // spelling, while matchesExactPrintedLabel below retains their contents.
    addProbe(count ? visible.slice(parts[count].index) : visible, maker);
    addProbe(
      parts
        .slice(count)
        .map(part => part[0])
        .join(' '),
      maker,
    );
  }
  const qualifiedMaker = qualifiedManufacturer
    ? printedManufacturer(qualifiedManufacturer)
    : undefined;
  const makerKey = qualifiedMaker ? printedLabelKey(qualifiedMaker) : '';
  if (qualifiedMaker && makerKey.length >= 2 && shown.startsWith(makerKey))
    addProbe(shown.slice(makerKey.length), qualifiedMaker);
  // OCR may omit the brackets around a flavor that the official index
  // omitted. One bounded head query can recover candidates, but a product
  // is still evidence only if its full title + maker equal the whole label.
  const literalHead = printedTitleHead(visible);
  const headKey = printedLabelKey(literalHead);
  const indexHead =
    headKey !== shown ? literalHead : compactPostfixHead(shown, knownForms);
  if (indexHead) {
    addProbe(indexHead);
    const head = printedLabelKey(indexHead);
    if (qualifiedMaker && makerKey.length >= 2 && head.startsWith(makerKey))
      addProbe(head.slice(makerKey.length), qualifiedMaker);
  }
  const matches = new Map<string, NutritionReferenceFood>();
  let complete = true;
  for (const { query, maker } of probes.values()) {
    if (!current()) return;
    const found = await search(query, maker).catch(() => undefined);
    if (!current() || !found) return;
    if (found.length >= NUTRITION_REFERENCE_RESULT_LIMIT) complete = false;
    for (const row of found)
      if (matchesExactPrintedLabel(row, shown))
        matches.set(printedFoodIdentity(row), row);
  }
  return { matches, complete };
}
