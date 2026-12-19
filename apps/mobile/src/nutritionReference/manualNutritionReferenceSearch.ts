import {
  catalogQueries,
  catalogSimilarity,
  distance as catalogSpellingDistance,
} from '../diet/mealMenuCatalogSimilarity';
import {
  hasManualMealProductVariant,
  manualMealManufacturerKey,
  manualMealProductIdentity,
  matchesManualCatalogVariant,
  matchesMealProductLabel,
  mealProductKey,
} from '../diet/mealMenuCatalogLabel';
import {
  correctedManualIcedCafeQuery,
  manualCafeManufacturer,
} from './americanoReferenceSearch';
import {
  buildManualNutritionCandidates,
  MAX_MANUAL_FOOD_QUERY_LENGTH,
} from './manualNutritionReferenceCandidates';
import {
  nutritionReferenceFoodFromRow,
  type NutritionReferenceExecutor,
  type NutritionReferenceFood,
  type NutritionReferenceSearch,
} from './nutritionReferenceSearch';
import {
  NUTRITION_REFERENCE_RESULT_LIMIT,
  type NutritionReferenceKind,
} from './nutritionReferenceQuery';
import { foodSearchName } from './foodSearchName';
import { manualSearchTerms } from './manualNutritionReferenceKeys';
import {
  hasUnverifiedSimilarMaker,
  matchesManualRepresentativeFamily,
  preservesUnverifiedRetailLabel,
  resolveManualReferenceManufacturer,
} from './manualNutritionReferenceIdentity';

type SimilarityOptions = {
  kind?: NutritionReferenceKind;
  limit: number;
  signal?: AbortSignal;
  keyword: readonly NutritionReferenceFood[];
};

export type ManualNutritionReferenceSearch = NutritionReferenceSearch & {
  searchSimilar?(
    input: string,
    options: SimilarityOptions,
  ): Promise<NutritionReferenceFood[]>;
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

/** Find bounded candidates from the same official rows for the manual picker
 * and photo lookup. The caller, not this read, decides whether to link a result. */
export function withManualNutritionSimilarity(
  executor: NutritionReferenceExecutor,
  reference: NutritionReferenceSearch,
): ManualNutritionReferenceSearch {
  return {
    ...reference,
    async searchSimilar(input, options) {
      const { limit, kind, signal, keyword } = options;
      if (signal?.aborted || !Number.isSafeInteger(limit) || limit <= 0)
        return [];
      if ([...input].length > MAX_MANUAL_FOOD_QUERY_LENGTH) return [];
      const wanted = mealProductKey(input);
      const terms = manualSearchTerms(input)
        .map(mealProductKey)
        .filter(Boolean);
      const cafe = manualCafeManufacturer(terms);
      const correctedCafe =
        cafe && keyword.length === 0 && reference.indexMode !== 'none'
          ? correctedManualIcedCafeQuery(cafe, catalogSpellingDistance)
          : undefined;
      if (cafe && correctedCafe) {
        // A unique known typo can reuse the existing indexed exact café lookup
        // rather than rank a potentially crowded general maker posting.
        const rows = await reference.search(correctedCafe, {
          kind,
          limit: Math.min(limit, NUTRITION_REFERENCE_RESULT_LIMIT),
        });
        if (signal?.aborted) return [];
        const matches = rows.filter(
          food =>
            manualMealManufacturerKey(food.manufacturer ?? '') ===
              cafe.manufacturer && matchesManualCatalogVariant(input, food),
        );
        if (matches.length)
          return matches.map(food => ({ ...food, match: 'similarity' }));
      }
      const plan = buildManualNutritionCandidates(
        input,
        cafe?.product ?? wanted,
        catalogQueries(cafe?.product ?? input).slice(1),
        reference.indexMode,
        kind,
        cafe?.manufacturer,
        reference.manualKindIndexes,
        hasManualMealProductVariant(input),
      );
      if (!plan) return [];
      const { rows } = await executor.execute(plan.sql, plan.parameters);
      if (signal?.aborted) return [];
      const candidates = rows.map(row =>
        nutritionReferenceFoodFromRow(row, reference.dataVersion),
      );
      const observed = [...keyword, ...candidates];
      const brand = resolveManualReferenceManufacturer(terms, observed, cafe);
      if (!brand && hasUnverifiedSimilarMaker(terms, observed)) return [];
      const seen = new Set(keyword.map(food => food.code));
      const ranked: {
        food: NutritionReferenceFood;
        score: number;
        order: number;
      }[] = [];
      const family: NutritionReferenceFood[] = [];
      for (const [order, food] of candidates.entries()) {
        if (
          seen.has(food.code) ||
          !matchesManualCatalogVariant(input, food) ||
          !preservesUnverifiedRetailLabel(input, food, brand)
        )
          continue;
        if (
          brand &&
          !matchesMealProductLabel(input, brand.manufacturer, {
            ...food,
            manufacturer: manualMealManufacturerKey(food.manufacturer ?? ''),
          })
        )
          continue;
        const normal = brand
          ? Math.max(
              catalogSimilarity(input, food),
              catalogSimilarity(brand.product, { ...food, manufacturer: null }),
            )
          : catalogSimilarity(input, food);
        // Existing loose phrase overlap is auxiliary, never sufficient by itself.
        const score = Math.max(
          normal >= 93 ? normal : 0,
          wholeNameSpellingScore(brand?.product ?? input, food.name),
          manualTermScore(input, brand?.product ?? wanted, food.name),
        );
        if (score) {
          seen.add(food.code);
          ranked.push({ food, score, order });
        } else if (
          !brand &&
          keyword.length === 0 &&
          matchesManualRepresentativeFamily(input, food)
        ) {
          seen.add(food.code);
          family.push(food);
        }
      }
      const result = ranked.length
        ? ranked
            .sort((a, b) => b.score - a.score || a.order - b.order)
            .map(({ food }) => food)
        : family;
      return result.slice(0, Math.min(limit, NUTRITION_REFERENCE_RESULT_LIMIT));
    },
  };
}
