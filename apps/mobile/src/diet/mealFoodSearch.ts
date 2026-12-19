import { normalizeFoodName, type CustomFood } from '@orot/domain';
import { sqliteFailureLabel } from '../storage/storageFailureDetail';
import {
  NUTRITION_REFERENCE_RESULT_LIMIT,
  type NutritionReferenceKind,
} from '../nutritionReference/nutritionReferenceQuery';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import {
  keywordNutritionScorer,
  manualNutritionScorer,
  type ManualNutritionScorer,
} from '../nutritionReference/manualNutritionSimilarityScoring';

export type MealFoodFilter = 'all' | 'custom' | NutritionReferenceKind;

export type MealFoodSearchResult =
  | { kind: 'custom'; food: CustomFood }
  | { kind: 'public'; food: NutritionReferenceFood };

export type MealFoodSearchSources = {
  /** The personal food store returns most recently used foods first. */
  listCustomFoods(): Promise<readonly CustomFood[]>;
  openReference(): Promise<ManualNutritionReferenceSearch>;
};

/** The exact personal prefix of the visible All page. The input is already in
 * the encrypted store's existing last-use/update/ID order. */
export function visibleCustomMealFoods(
  foods: readonly CustomFood[],
  query: string,
): readonly CustomFood[] {
  const normalized = normalizeFoodName(query);
  return normalized
    ? foods
        .filter(food => normalizeFoodName(food.name).includes(normalized))
        .slice(0, NUTRITION_REFERENCE_RESULT_LIMIT)
    : [];
}

/** Personal and exact catalog results retain their order. Similarity only fills
 * the remainder of the same page and never supplies or changes a food record. */
export async function searchMealFoods(
  sources: MealFoodSearchSources,
  query: string,
  filter: MealFoodFilter,
  signal?: AbortSignal,
): Promise<MealFoodSearchResult[]> {
  const normalized = normalizeFoodName(query);
  if (!normalized || signal?.aborted) return [];

  const results: MealFoodSearchResult[] = [];
  if (filter === 'all' || filter === 'custom') {
    const customFoods = await sources.listCustomFoods();
    if (signal?.aborted) return [];
    for (const food of visibleCustomMealFoods(customFoods, query))
      results.push({ kind: 'custom', food });
  }

  const limit = NUTRITION_REFERENCE_RESULT_LIMIT - results.length;
  if (filter !== 'custom' && limit > 0) {
    const reference = await sources.openReference();
    if (signal?.aborted) return [];
    const kind = filter === 'all' ? undefined : filter;
    const official = await searchOfficialMealFoods(reference, query, {
      kind,
      limit,
      signal,
    });
    if (signal?.aborted) return [];
    for (const food of official) results.push({ kind: 'public', food });
  }
  return results;
}

type OfficialSearchOptions = {
  readonly kind?: NutritionReferenceKind;
  readonly limit: number;
  readonly signal?: AbortSignal;
  readonly current?: () => boolean;
  readonly observeScorer?: (score: ManualNutritionScorer) => void;
  readonly unavailableSimilarity?: (error: unknown) => void;
};

/** Both callers share the public All result pool and its original ordering. */
async function searchOfficialMealFoods(
  reference: Pick<ManualNutritionReferenceSearch, 'search' | 'searchSimilar'>,
  query: string,
  {
    kind,
    limit,
    signal,
    current,
    observeScorer,
    unavailableSimilarity,
  }: OfficialSearchOptions,
) {
  const retired = () => signal?.aborted || current?.() === false;
  if (retired()) return [];
  const keyword = await reference.search(query, {
    ...(kind === undefined ? {} : { kind }),
    limit,
  });
  if (retired()) return [];
  const distinct = new Map<string, NutritionReferenceFood>();
  for (const food of keyword)
    if (!distinct.has(food.code)) distinct.set(food.code, food);
  const remaining = limit - distinct.size;
  if (remaining > 0 && reference.searchSimilar) {
    const similar = await reference
      .searchSimilar(query, {
        kind,
        limit: remaining,
        signal,
        keyword: [...distinct.values()],
        ...(observeScorer ? { observeScorer } : {}),
      })
      .catch((error: unknown) => {
        unavailableSimilarity?.(error);
        return [];
      });
    if (retired()) return [];
    for (const food of similar)
      if (!distinct.has(food.code)) distinct.set(food.code, food);
  }
  return [...distinct.values()].slice(0, limit);
}

type OfficialReference = Pick<
  ManualNutritionReferenceSearch,
  'search' | 'searchSimilar'
> &
  Partial<Pick<ManualNutritionReferenceSearch, 'dataVersion'>>;

/** Rank exactly the mixed All page, excluding no candidate merely on source
 * kind or nutrition. Keep the visible All order for equal scores across
 * both sources; package evidence does not give automatic links a second rank. */
export async function highestRankedMealFood(
  openReference: () => Promise<OfficialReference>,
  query: string,
  personal: readonly CustomFood[],
  options: Pick<OfficialSearchOptions, 'signal' | 'current'>,
) {
  if (!normalizeFoodName(query)) return { status: 'no-match' } as const;
  const retired = () =>
    options.signal?.aborted || options.current?.() === false;
  if (retired()) return { status: 'cancelled' } as const;
  const limit = NUTRITION_REFERENCE_RESULT_LIMIT - personal.length;
  let official: readonly NutritionReferenceFood[] = [];
  let score: ManualNutritionScorer | undefined;
  if (limit > 0) {
    const reference = await openReference().catch(() => undefined);
    if (retired()) return { status: 'cancelled' } as const;
    if (!reference) return { status: 'unavailable' } as const;
    const read = () =>
      readOfficialMealRanking(reference, query, { ...options, limit });
    let fetched = await read();
    // Retry a typed transient read once; never combine two partial pages.
    if (fetched.retryableSimilarity && !retired()) fetched = await read();
    if (retired()) return { status: 'cancelled' } as const;
    if (
      fetched.unavailable ||
      (reference.dataVersion !== undefined &&
        fetched.rows.some(row => row.dataVersion !== reference.dataVersion))
    )
      return { status: 'unavailable' } as const;
    official = fetched.rows;
    score = fetched.score;
  }

  const candidates: MealFoodSearchResult[] = [
    ...personal.map(food => ({ kind: 'custom' as const, food })),
    ...official.map(food => ({ kind: 'public' as const, food })),
  ];
  if (!candidates.length) return { status: 'no-match' } as const;
  const scorePublic = score ?? keywordNutritionScorer(query, official);
  const scoreCustom = manualNutritionScorer(query);
  const rank = (candidate: MealFoodSearchResult) =>
    candidate.kind === 'public'
      ? scorePublic(candidate.food)
      : scoreCustom({
          name: candidate.food.name,
          manufacturer: null,
          representativeName: null,
          category: null,
        });
  let best = candidates[0]!;
  let bestScore = rank(best);
  for (const candidate of candidates.slice(1)) {
    const value = rank(candidate);
    // Keep real headline differences for two returned below-floor rows.
    const comparison =
      value.score - bestScore.score ||
      (value.score ? 0 : value.headline - bestScore.headline);
    if (comparison > 0) {
      best = candidate;
      bestScore = value;
    }
  }
  return { status: 'match', result: best } as const;
}

/** Keep manual partial display separate from automatic commitment. Only the
 * actual shared similarity read can name a transient SQLite retry here. */
async function readOfficialMealRanking(
  reference: Pick<ManualNutritionReferenceSearch, 'search' | 'searchSimilar'>,
  query: string,
  options: Pick<OfficialSearchOptions, 'signal' | 'current' | 'limit'>,
) {
  let score: ManualNutritionScorer | undefined;
  let unavailable = false;
  let retryableSimilarity = false;
  const rows = await searchOfficialMealFoods(reference, query, {
    ...options,
    observeScorer: next => {
      score = next;
    },
    unavailableSimilarity: error => {
      unavailable = true;
      const kind = sqliteFailureLabel(error);
      retryableSimilarity =
        kind === 'BUSY' ||
        kind === 'LOCKED' ||
        kind === 'CODE_5' ||
        kind === 'CODE_6';
    },
  }).catch(() => {
    unavailable = true;
    return [];
  });
  return { rows, score, unavailable, retryableSimilarity };
}
