import {
  catalogSimilarity,
  distance as catalogSpellingDistance,
} from '../diet/mealMenuCatalogSimilarity';
import {
  manualMealProductIdentity,
  mealProductKey,
} from '../diet/mealMenuCatalogLabel';
import { manualCafeManufacturer } from './americanoReferenceSearch';
import { foodSearchName } from './foodSearchName';
import { resolveManualReferenceManufacturer } from './manualNutritionReferenceIdentity';
import { manualSearchTerms } from './manualNutritionReferenceKeys';
import type { NutritionReferenceFood } from './nutritionReferenceSearch';

export type ManualNutritionScorer = (
  food: Parameters<typeof catalogSimilarity>[1],
) => {
  score: number;
  headline: number;
};

/** Compare the entire dish even when its displayed words are reordered.
 * Parenthetical/package labels do not vote against the actual food name. */
function manualTermScore(
  input: string,
  product: string,
  label: string,
): number {
  const words = manualSearchTerms;
  const generic = new Set(['커피', '카페', '음료', 'coffee', 'cafe']);
  const wanted = words(input)
    .map(mealProductKey)
    .filter(term => term && product.includes(term));
  const key = foodSearchName(label);
  const offered = words(label)
    .map(foodSearchName)
    .filter(term => term && key.includes(term) && !generic.has(term));
  if (wanted.length < 2 || wanted.length !== offered.length) return 0;
  const pending: string[] = [];
  for (const term of wanted) {
    const exact = offered.indexOf(term);
    if (exact < 0) pending.push(term);
    else offered.splice(exact, 1);
  }
  if (pending.length === 0) return 101;
  if (pending.length !== 1 || pending[0]!.length < 3 || offered[0]!.length < 3)
    return 0;
  return catalogSpellingDistance(pending[0]!, offered[0]!) === 1 ? 88 : 0;
}

function wholeNameSpellingScore(input: string, label: string): number {
  // Pack size changes the selected reference, not the product identity.
  const wanted = manualMealProductIdentity(input);
  const candidate = manualMealProductIdentity(label);
  if (wanted.length < 2 || !candidate) return 0;
  if (wanted === candidate) return 102;
  return catalogSpellingDistance(wanted, candidate) === 1 ? 96 : 0;
}

/** Score the same official result for UI similarity and automatic attachment.
 * This scores a row already returned by search; it never authorizes another. */
export function manualNutritionScorer(
  input: string,
  brand?: ReturnType<typeof resolveManualReferenceManufacturer>,
): ManualNutritionScorer {
  const wanted = mealProductKey(input);
  return food => {
    const normal = brand
      ? Math.max(
          catalogSimilarity(input, food),
          catalogSimilarity(brand.product, { ...food, manufacturer: null }),
        )
      : catalogSimilarity(input, food);
    // Existing loose phrase overlap is auxiliary, never sufficient by itself.
    return {
      headline: normal,
      score: Math.max(
        normal >= 93 ? normal : 0,
        wholeNameSpellingScore(brand?.product ?? input, food.name),
        manualTermScore(input, brand?.product ?? wanted, food.name),
      ),
    };
  };
}

/** A full keyword page or unavailable similarity read has no wider search
 * context. Score the returned rows using their own observed maker evidence. */
export function keywordNutritionScorer(
  input: string,
  keyword: readonly NutritionReferenceFood[],
) {
  const terms = manualSearchTerms(input).map(mealProductKey).filter(Boolean);
  return manualNutritionScorer(
    input,
    resolveManualReferenceManufacturer(
      terms,
      keyword,
      manualCafeManufacturer(terms),
    ),
  );
}
