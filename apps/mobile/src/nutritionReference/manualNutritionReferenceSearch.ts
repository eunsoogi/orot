import {
  catalogQueries,
  distance as catalogSpellingDistance,
} from '../diet/mealMenuCatalogSimilarity';
import {
  hasManualMealProductVariant,
  manualMealManufacturerKey,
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
  exactManualNutritionIdentityBucket,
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
import { manualSearchTerms } from './manualNutritionReferenceKeys';
import { readManualNutritionLexicalAlias } from './manualNutritionLexicalAlias';
import {
  manualNutritionScorer,
  type ManualNutritionScorer,
} from './manualNutritionSimilarityScoring';
import {
  hasUnverifiedSimilarMaker,
  indexedProductWithoutVerifiedMaker,
  matchesManualRepresentativeFamily,
  preservesUnverifiedRetailLabel,
  resolveManualReferenceManufacturer,
} from './manualNutritionReferenceIdentity';

type SimilarityOptions = {
  kind?: NutritionReferenceKind;
  limit: number;
  signal?: AbortSignal;
  keyword: readonly NutritionReferenceFood[];
  observeScorer?: (score: ManualNutritionScorer) => void;
  /** Let the shared All ranker see every row in the existing bounded probe. */
  allCandidates?: boolean;
};

export type ManualNutritionReferenceSearch = NutritionReferenceSearch & {
  searchSimilar?(
    input: string,
    options: SimilarityOptions,
  ): Promise<NutritionReferenceFood[]>;
};

/** Find bounded candidates from the same official rows for the manual picker
 * and photo lookup. The caller, not this read, decides whether to link a result. */
export function withManualNutritionSimilarity(
  executor: NutritionReferenceExecutor,
  reference: NutritionReferenceSearch,
): ManualNutritionReferenceSearch {
  return {
    ...reference,
    async searchSimilar(input, options) {
      const { limit, kind, signal, keyword, observeScorer, allCandidates } =
        options;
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
      let corrected: readonly NutritionReferenceFood[] = [];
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
        if (matches.length) {
          observeScorer?.(
            manualNutritionScorer(
              input,
              resolveManualReferenceManufacturer(terms, matches, cafe),
            ),
          );
          if (!allCandidates)
            return matches.map(food => ({ ...food, match: 'similarity' }));
          corrected = matches;
        }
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
        allCandidates,
      );
      if (!plan)
        return corrected.map(food => ({ ...food, match: 'similarity' }));
      const { rows } = await executor.execute(plan.sql, plan.parameters);
      if (signal?.aborted) return [];
      const candidates = rows.map(row =>
        nutritionReferenceFoodFromRow(row, reference.dataVersion),
      );
      const observed = [...keyword, ...corrected, ...candidates];
      if (allCandidates) {
        const manufacturer = resolveManualReferenceManufacturer(
          terms,
          observed,
          undefined,
          true,
        );
        const product = manufacturer
          ? indexedProductWithoutVerifiedMaker(input, manufacturer)
          : undefined;
        const bucket = product
          ? exactManualNutritionIdentityBucket(product)
          : null;
        const complete = bucket
          ? (await executor.execute(bucket.sql, bucket.parameters)).rows.map(
              row => nutritionReferenceFoodFromRow(row, reference.dataVersion),
            )
          : [];
        if (signal?.aborted) return [];
        const lexical =
          kind === undefined
            ? await readManualNutritionLexicalAlias(
                executor,
                reference.dataVersion,
                input,
                signal,
              )
            : [];
        if (signal?.aborted) return [];
        const recalled = [...corrected, ...candidates, ...complete, ...lexical];
        return recalled.map(food => ({
          ...food,
          match: 'similarity',
        }));
      }
      const brand = resolveManualReferenceManufacturer(terms, observed, cafe);
      const scoreFood = manualNutritionScorer(input, brand);
      observeScorer?.(scoreFood);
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
        const { score } = scoreFood(food);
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
