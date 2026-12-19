import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  printedLabelKey,
  printedLabelWords,
  printedManufacturerTitleKeys,
} from './mealMenuCatalogPrintedIdentity';

import {
  retailTitleParts,
  withoutRetailPackageSyntax,
} from './mealMenuRetailIdentity';

function withoutLiteralMaker(words: readonly string[], maker: string) {
  if (maker.length < 2) return words;
  let prefix = '';
  for (const [index, word] of words.entries()) {
    prefix += word;
    if (prefix === maker) return words.slice(index + 1);
    if (prefix.startsWith(maker)) {
      return [prefix.slice(maker.length), ...words.slice(index + 1)];
    }
    if (!maker.startsWith(prefix)) break;
  }
  return words;
}

function canonicalProductWords(food: NutritionReferenceFood) {
  const makers = printedManufacturerTitleKeys(food.manufacturer);
  let source = food.name.normalize('NFKC');
  for (;;) {
    const parts = retailTitleParts(source);
    let words: readonly string[] = printedLabelWords(
      withoutRetailPackageSyntax(parts.main),
    ).map(printedLabelKey);
    for (const maker of makers) {
      const subject = withoutLiteralMaker(words, maker);
      if (subject === words) continue;
      words = subject;
      break;
    }
    if (words.length || parts.wrapped.length !== 1) return words;
    const next = parts.wrapped[0]!;
    if (next.length >= source.length) return words;
    source = next;
  }
}

function hasLiteralSpan(words: readonly string[], key: string) {
  if (key.length < 2) return false;
  return words.some((_, start) => {
    let span = '';
    for (let i = start; i < words.length; i++) {
      span += words[i]!;
      if (span === key) return true;
      if (!key.startsWith(span)) break;
    }
    return false;
  });
}

function canonicalSuffixes(words: readonly string[]) {
  const suffixes = new Set<string>();
  let suffix = '';
  for (let index = words.length - 1; index >= 0; index--) {
    suffix = words[index] + suffix;
    if (suffix.length >= 2) suffixes.add(suffix);
  }
  return suffixes;
}

export function printedFoodClass(food: NutritionReferenceFood) {
  const words = canonicalProductWords(food);
  const category = printedLabelKey(food.category ?? '');
  const representative = printedLabelKey(food.representativeName ?? '');
  // Source type fields do not override the actual product words.
  const documented = [representative, category].filter(key =>
    hasLiteralSpan(words, key),
  );
  const suffixes = canonicalSuffixes(words);
  return {
    words,
    category,
    documented,
    suffixes,
    probes: new Set([...documented, ...suffixes]),
  };
}

type PrintedFoodClass = ReturnType<typeof printedFoodClass>;

/** Compare two verified products, not OCR words. Shared aligned title
 * structure or a literal type supported by official metadata is evidence.
 * An isolated shared word in a competing product remains uncertain. */
export function comparePrintedFoodClasses(
  claimed: PrintedFoodClass,
  observed: PrintedFoodClass,
): 'same' | 'uncertain' | 'unrelated' {
  if (!claimed.words.length || !observed.words.length) return 'uncertain';
  if (
    [...claimed.suffixes].some(key => observed.suffixes.has(key)) ||
    claimed.documented.some(key => hasLiteralSpan(observed.words, key)) ||
    observed.documented.some(key => hasLiteralSpan(claimed.words, key))
  )
    return 'same';

  const sharedClassWord =
    [...claimed.probes].some(key => hasLiteralSpan(observed.words, key)) ||
    [...observed.probes].some(key => hasLiteralSpan(claimed.words, key));
  if (!sharedClassWord) return 'unrelated';
  return claimed.category && claimed.category === observed.category
    ? 'same'
    : 'uncertain';
}
