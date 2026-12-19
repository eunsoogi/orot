import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import {
  compatibleMealSnackAlias,
  snackName,
} from './mealSnackCatalogIdentity';

type SeenSpelling = {
  index: number;
  name: string;
  canonical: boolean;
  explicit: boolean;
};

/** If the model emits a known misspelling and its actual canonical spelling
 * for one variant, that is one recognized item, not two database queries
 * for different products. Never collapse different variants, generic
 * category words, or separate correctly spelled entries this way. */
function collapseRecognizedSnackSpellings(
  names: readonly string[],
  hints: Map<string, string>,
): readonly string[] {
  const groups = new Map<string, SeenSpelling[]>();
  for (const [index, name] of names.entries()) {
    const [request = name, producer] =
      hints.get(name)?.split(productLabelHintSeparator) ?? [];
    const corrected = compatibleMealSnackAlias(name, request, producer);
    const variant = corrected && snackName(corrected, false);
    if (!variant) continue;
    const canonical = snackName(name, false);
    const key = JSON.stringify([variant.family, variant.variant]);
    const group = groups.get(key) ?? [];
    group.push({
      index,
      name,
      canonical: Boolean(canonical),
      explicit: Boolean(canonical?.explicit && !canonical.repeatedCategory),
    });
    groups.set(key, group);
  }
  const replacements = new Map<number, string>();
  const removed = new Set<number>();
  for (const group of groups.values()) {
    if (group.every(spelling => spelling.canonical)) continue;
    const recognized =
      group.find(spelling => spelling.canonical && spelling.explicit) ??
      group.find(spelling => spelling.canonical);
    if (!recognized) continue;
    replacements.set(group[0]!.index, recognized.name);
    for (const spelling of group) {
      if (spelling !== recognized) hints.delete(spelling.name);
      if (spelling.index !== group[0]!.index) removed.add(spelling.index);
    }
  }
  return removed.size
    ? names.flatMap((name, index) =>
        removed.has(index) ? [] : [replacements.get(index) ?? name],
      )
    : names;
}

export function recognizedMenuNames(
  names: readonly string[],
  hints: Map<string, string>,
) {
  const distinct = collapseRecognizedSnackSpellings(names, hints);
  return {
    status: 'names' as const,
    names: distinct,
    ...(hints.size ? { catalogHints: Object.fromEntries(hints) } : {}),
  };
}
