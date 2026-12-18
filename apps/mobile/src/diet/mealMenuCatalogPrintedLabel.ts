import { foodSearchName } from '../nutritionReference/foodSearchName';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';

export const maximumPackageLabelLines = 8;
const maximumLabelLength = 60;
// Do not drop words in parentheses: package flavors can be printed there.
const words = (text: string) =>
  text.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
const labelKey = (text: string) => foodSearchName(words(text).join(' '));

/** Purely local corroboration, not a second meal detector. A full printed label
 * must refine a food already recognized by the model, and all exact matching
 * rows must refer to the same processed product. Never join separate lines or
 * choose between different products shown with one generic model result. */
async function uniqueMealProductFromPrintedLabel(
  recognized: string,
  printed: readonly string[],
  search: (query: string) => Promise<readonly NutritionReferenceFood[]>,
  current: () => boolean,
): Promise<NutritionReferenceFood | undefined> {
  const anchor = labelKey(recognized);
  if (anchor.length < 2 || !current()) return undefined;
  const labels = new Map<string, string>();
  for (const line of printed.slice(0, maximumPackageLabelLines)) {
    if (line.length > maximumLabelLength) continue;
    const key = labelKey(line);
    // Suffix anchoring retains product qualifiers before the recognized food
    // and rejects a mention such as "요구르트맛 젤리".
    if (key.length > anchor.length && key.endsWith(anchor))
      labels.set(key, line);
  }
  // Even an exact catalog match does not identify which product the model saw
  // when a second printed label names a different candidate of the same kind.
  if (labels.size !== 1) return undefined;

  const candidates = new Map<string, NutritionReferenceFood>();
  for (const [shown, label] of labels) {
    const parts = words(label);
    const queries = new Set([
      parts.join(' '),
      parts.slice(1).join(' '),
      parts.slice(2).join(' '),
    ]);
    for (const query of queries) {
      if (labelKey(query).length <= anchor.length) continue;
      if (!current()) return undefined;
      const found = await search(query);
      if (!current()) return undefined;
      for (const food of found) {
        const foodKey = labelKey(food.name);
        // Exact package letters corroborate identity, not preparation. Reuse
        // the ordinary same-food rules after treating the maker as confirmed.
        if (
          food.kind !== 'processed' ||
          !foodKey.endsWith(anchor) ||
          !catalogSimilarity(recognized, { ...food, manufacturer: null })
        )
          continue;
        const manufacturer = food.manufacturer?.replace(
          /^(?:\(주\)|주식회사|유한회사)\s*/u,
          '',
        );
        if (
          foodKey !== shown &&
          (!manufacturer || labelKey(manufacturer) + foodKey !== shown)
        )
          continue;
        candidates.set(food.code, food);
        if (candidates.size > 1) return undefined;
      }
    }
  }
  return candidates.values().next().value;
}

/** Keep the local label path isolated from handwritten hints and history. */
export async function printedMealCatalog<T>(
  names: readonly string[],
  hints: Readonly<Record<string, string>> | undefined,
  labels: readonly string[],
  current: () => boolean,
  search: (query: string) => Promise<readonly NutritionReferenceFood[]>,
  toItem: (food: NutritionReferenceFood) => T | undefined,
  keyForName: (name: string) => string,
): Promise<ReadonlyMap<string, T>> {
  const matches = new Map<string, T>();
  for (const name of names) {
    if (!current()) break;
    // A provider's explicit product/variant evidence uses the normal ranker.
    if (Object.hasOwn(hints ?? {}, name)) continue;
    const food = await uniqueMealProductFromPrintedLabel(
      name,
      labels,
      search,
      current,
    );
    const item = food && current() ? toItem(food) : undefined;
    if (item) matches.set(keyForName(name), item);
  }
  return matches;
}
