import { normalizeFoodName, type CustomFood } from '@orot/domain';
import { sqliteFailureLabel } from '../storage/storageFailureDetail';
import {
  NUTRITION_REFERENCE_RESULT_LIMIT,
  type NutritionReferenceKind,
} from '../nutritionReference/nutritionReferenceQuery';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import { rankMealFoods } from './mealFoodProductSimilarity';
import { mealProductKey } from './mealMenuCatalogLabel';
import { mealCatalogEmptyQuery } from './mealMenuCatalogSearch';
import { mealPackageSearchInput } from './mealPackageSearchIdentity';

export type MealFoodFilter = 'all' | 'custom' | NutritionReferenceKind;

export type MealFoodSearchResult =
  | { kind: 'custom'; food: CustomFood }
  | { kind: 'public'; food: NutritionReferenceFood };

export type MealFoodSearchSources = {
  /** The personal food store returns most recently used foods first. */
  listCustomFoods(): Promise<readonly CustomFood[]>;
  openReference(): Promise<ManualNutritionReferenceSearch>;
};

/** Personal candidates stay on the local encrypted store's existing bounded
 * read and retain their last-use/update/ID order for equal similarity. */
export function findCustomMealFoods(
  foods: readonly CustomFood[],
  query: string,
): readonly CustomFood[] {
  const normalized = normalizeFoodName(query);
  return normalized
    ? foods.filter(food => normalizeFoodName(food.name).includes(normalized))
    : [];
}

/** All collection starts both public lanes even when one lane fills the page.
 * The shared scorer truncates only after comparing every returned candidate. */
export async function searchMealFoods(
  sources: MealFoodSearchSources,
  query: string,
  filter: MealFoodFilter,
  signal?: AbortSignal,
): Promise<MealFoodSearchResult[]> {
  if (!normalizeFoodName(query) || signal?.aborted) return [];
  const limit = NUTRITION_REFERENCE_RESULT_LIMIT;
  const personal =
    filter === 'all' || filter === 'custom'
      ? await sources.listCustomFoods()
      : [];
  if (signal?.aborted) return [];
  const local: ReadPersonalFoodCandidates = text =>
    findCustomMealFoods(personal, text);
  if (filter === 'custom') return customRows(local(query)).slice(0, limit);

  const reference = await sources.openReference();
  if (signal?.aborted) return [];
  const all = filter === 'all';
  const official = await readOfficialMealPage(
    reference,
    query,
    {
      kind: all ? undefined : filter,
      all,
      signal,
    },
    local,
  );
  if (signal?.aborted) return [];
  const publicRows = official.rows.map(food => ({
    kind: 'public' as const,
    food,
  }));
  return all
    ? rankMealFoods(official.query, [
        ...customRows(official.personal),
        ...publicRows,
      ])
        .slice(0, limit)
        .map(({ result }) => result)
    : publicRows.slice(0, limit);
}

type OfficialReference = Pick<
  ManualNutritionReferenceSearch,
  'search' | 'searchSimilar'
> &
  Partial<Pick<ManualNutritionReferenceSearch, 'dataVersion'>>;

type SearchLifetime = {
  readonly signal?: AbortSignal;
  readonly current?: () => boolean;
};
type OfficialRead = SearchLifetime & {
  readonly kind?: NutritionReferenceKind;
  readonly all: boolean;
};

type ReadPersonalFoodCandidates = (query: string) => readonly CustomFood[];

const customRows = (foods: readonly CustomFood[]) =>
  foods.map(food => ({ kind: 'custom' as const, food }));

/** This is the same discovery and rank as manual All. A partial failed read
 * may populate the picker but is not authority to commit a different row. */
export async function highestRankedMealFood(
  openReference: () => Promise<OfficialReference>,
  query: string,
  personal: readonly CustomFood[] | ReadPersonalFoodCandidates,
  options: SearchLifetime,
) {
  if (!normalizeFoodName(query)) return { status: 'no-match' } as const;
  const retired = () =>
    options.signal?.aborted || options.current?.() === false;
  if (retired()) return { status: 'cancelled' } as const;
  const reference = await openReference().catch(() => undefined);
  if (retired()) return { status: 'cancelled' } as const;
  if (!reference) return { status: 'unavailable' } as const;
  const local = typeof personal === 'function' ? personal : () => personal;
  const read = () =>
    readOfficialMealPage(
      reference,
      query,
      { ...options, all: true },
      local,
    ).catch(() => ({
      rows: [],
      unavailable: true,
      retryableSimilarity: false,
      query,
      personal: [],
    }));
  let fetched = await read();
  if (fetched.retryableSimilarity && !retired()) fetched = await read();
  if (retired()) return { status: 'cancelled' } as const;
  if (
    fetched.unavailable ||
    (reference.dataVersion !== undefined &&
      fetched.rows.some(row => row.dataVersion !== reference.dataVersion))
  )
    return { status: 'unavailable' } as const;

  const ranked = rankMealFoods(fetched.query, [
    ...customRows(fetched.personal),
    ...fetched.rows.map(food => ({ kind: 'public' as const, food })),
  ]);

  const [best] = ranked;
  if (!best) return { status: 'no-match' } as const;
  const ties = ranked.filter(candidate => candidate.score === best.score);
  const plainDishes = ties.flatMap(({ result }) =>
    result.kind === 'public' &&
    result.food.kind === 'dish' &&
    result.food.manufacturer === null
      ? [mealProductKey(result.food.name)]
      : [],
  );
  // This does not change the stable winner. It only allows the caller to
  // re-query if an already owned example independently specifies the dish.
  const genericDishTie =
    plainDishes.length === ties.length &&
    new Set(plainDishes).size > 1 &&
    !plainDishes.includes(mealProductKey(fetched.query));
  return {
    status: 'match',
    result: best.result,
    genericDishTie,
    usedAlias: fetched.query !== query,
  } as const;
}

/** Try a known equivalent alias only after a genuinely empty All lookup. */
async function readOfficialMealPage(
  reference: OfficialReference,
  query: string,
  options: OfficialRead,
  readPersonal: ReadPersonalFoodCandidates,
) {
  const { title, amount } = options.all
    ? mealPackageSearchInput(query)
    : { title: query };
  const personal = readPersonal(title);
  const literal = await readOfficialMealFoods(reference, title, options);
  const alias =
    options.all &&
    !personal.length &&
    !literal.unavailable &&
    !literal.rows.length &&
    !options.signal?.aborted &&
    options.current?.() !== false
      ? mealCatalogEmptyQuery(title)
      : undefined;
  if (!alias) return { ...literal, query, personal };
  const recovered = await readOfficialMealFoods(reference, alias, options);
  const aliasPersonal =
    options.signal?.aborted || options.current?.() === false
      ? []
      : readPersonal(alias);
  return {
    ...recovered,
    query: amount ? alias + ' ' + amount : alias,
    personal: aliasPersonal,
  };
}

async function readOfficialMealFoods(
  reference: OfficialReference,
  query: string,
  { kind, all, signal, current }: OfficialRead,
) {
  const retired = () => signal?.aborted || current?.() === false;
  const limit = NUTRITION_REFERENCE_RESULT_LIMIT;
  let unavailable = false;
  let retryableSimilarity = false;
  if (retired()) return { rows: [], unavailable, retryableSimilarity };
  const keyword = await reference.search(query, {
    ...(kind === undefined ? {} : { kind }),
    limit,
  });
  if (retired()) return { rows: [], unavailable, retryableSimilarity };
  const distinct = new Map<string, NutritionReferenceFood>();
  for (const food of keyword)
    if (!distinct.has(food.code)) distinct.set(food.code, food);
  const remaining = all ? limit : limit - distinct.size;
  if (remaining > 0 && reference.searchSimilar) {
    const similar = await reference
      .searchSimilar(query, {
        kind,
        limit: remaining,
        signal,
        keyword: [...distinct.values()],
        ...(all ? { allCandidates: true } : {}),
      })
      .catch((error: unknown) => {
        unavailable = true;
        const failure = sqliteFailureLabel(error);
        retryableSimilarity =
          failure === 'BUSY' ||
          failure === 'LOCKED' ||
          failure === 'CODE_5' ||
          failure === 'CODE_6';
        return [];
      });
    if (retired()) return { rows: [], unavailable, retryableSimilarity };
    for (const food of similar)
      if (!distinct.has(food.code)) distinct.set(food.code, food);
  }
  return { rows: [...distinct.values()], unavailable, retryableSimilarity };
}
