import type { MealFoodSearchResult } from './mealFoodSearch';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { manualCafeManufacturer } from '../nutritionReference/americanoReferenceSearch';
import { matchesManualRepresentativeFamily } from '../nutritionReference/manualNutritionReferenceIdentity';
import {
  mealCatalogFoodForm,
  variantKey,
  manualMealManufacturerKey,
  mealProductKey,
} from './mealMenuCatalogLabel';
import { printedRetailTitleKey } from './mealMenuCatalogPrintedNutrition';
import { distance, foodForm } from './mealMenuCatalogSimilarity';
import { withoutRetailPackageSyntax } from './mealMenuRetailIdentity';
import {
  mealPackageSearchInput,
  packageSizeMatches,
  packageTitleMatches,
} from './mealPackageSearchIdentity';
import {
  equivalentMealFlavorComposition,
  primaryMealFlavorTitle,
} from './mealProductQualifier';
import {
  completeNamedProductWords,
  declaredManufacturerAlias,
  literalManufacturerRemainder,
  retailProductMarks,
} from './mealFoodProductTermEvidence';

type Product = Pick<
  NutritionReferenceFood,
  'name' | 'manufacturer' | 'representativeName'
> &
  Partial<Pick<NutritionReferenceFood, 'kind'>>;

const separator = /[^\p{L}\p{N}]/u;

function literalProductKey(title: string) {
  return printedRetailTitleKey(title)
    .split(retailProductMarks)
    .map(part =>
      separator.test(part) && part.length === 1 ? part : mealProductKey(part),
    )
    .join('');
}

function productWords(title: string) {
  return (title.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map(mealProductKey)
    .filter(Boolean);
}

function productTitle(name: string) {
  const title = withoutRetailPackageSyntax(name, true);
  const key = literalProductKey(title);
  return {
    title,
    key,
    words: productWords(title),
    form: mealCatalogFoodForm(name) ?? foodForm(mealProductKey(title)),
    variant: variantKey(mealProductKey(name)),
  };
}

function afterNamedManufacturer(
  title: ReturnType<typeof productTitle>,
  registered: string,
  alias?: string,
) {
  const retained = literalManufacturerRemainder(title.title, registered, alias);
  return retained
    ? {
        ...title,
        title: retained,
        key: literalProductKey(retained),
        words: productWords(retained),
      }
    : undefined;
}

function tokenOverlap(left: readonly string[], right: readonly string[]) {
  if (!left.length || !right.length) return 0;
  const remaining = [...right];
  let shared = 0;
  for (const word of left) {
    const index = remaining.indexOf(word);
    if (index < 0) continue;
    remaining.splice(index, 1);
    shared++;
  }
  return (2 * shared) / (left.length + right.length);
}

function spellingSimilarity(left: string, right: string) {
  const length = Math.max(
    left.normalize('NFD').length,
    right.normalize('NFD').length,
  );
  return length ? 1 - distance(left, right) / length : 0;
}

/** One order, independent of candidate discovery, nutrients and source kind.
 * Product attributes affect similarity; even the weakest real row gets a score.
 * A known title wins over mere resemblance; unrelated metadata cannot make
 * two equally named source rows rank differently. */
export function mealFoodProductScorer(query: string) {
  const wanted = productTitle(query);
  const knownMaker = manualCafeManufacturer(wanted.words);
  return (food: Product) => {
    const offered = productTitle(food.name);
    const registered = food.manufacturer ?? '';
    const maker = manualMealManufacturerKey(registered);
    const makerAlias =
      knownMaker?.manufacturer === maker
        ? declaredManufacturerAlias(wanted.words, knownMaker.product)
        : undefined;
    const described =
      afterNamedManufacturer(wanted, registered) ??
      (makerAlias
        ? afterNamedManufacturer(wanted, registered, makerAlias)
        : undefined);
    // Registered producer metadata matters only when named in the query.
    // Legal aliases remain equal, as do same-title rows with no named maker.
    if (wanted.key && wanted.key === offered.key)
      return 10000 + (described ? 10 : 0);
    const unbranded = afterNamedManufacturer(offered, registered);
    const target = described ?? wanted;
    const named = unbranded ?? offered;
    // The same complete product and verified requested maker is an exact
    // identity even when the official name stores the maker separately.
    if (target.key && target.key === named.key) return described ? 10010 : 9900;
    if (equivalentMealFlavorComposition(target, named))
      return described ? 9940 : 9890;
    // A flavor is not its carrier. Compare the literal outer food when forms
    // differ; when they agree, preserve the full flavor and title evidence.
    const [coreTarget, coreNamed] =
      target.form === named.form
        ? [target, named]
        : [
            primaryMealFlavorTitle(target, productTitle),
            primaryMealFlavorTitle(named, productTitle),
          ];
    // A named maker can corroborate a complete product phrase, not erase a
    // variant or mark. A verified prepared family can corroborate the whole
    // lexical stem even when the published title includes a preparation detail.
    const namedWords =
      described && completeNamedProductWords(coreTarget, coreNamed);
    const phrase = namedWords
      ? spellingSimilarity(coreTarget.key, namedWords)
      : 0;
    const family =
      food.kind &&
      food.representativeName &&
      matchesManualRepresentativeFamily(query, { ...food, kind: food.kind })
        ? spellingSimilarity(
            coreTarget.key,
            mealProductKey(food.representativeName),
          )
        : 0;
    const spelling = Math.max(
      spellingSimilarity(coreTarget.key, coreNamed.key),
      phrase,
      family,
    );
    const words = Math.max(
      tokenOverlap(coreTarget.words, coreNamed.words),
      phrase,
    );
    const form =
      target.form || named.form ? (target.form === named.form ? 1 : 0) : 1;
    const variant = target.variant === named.variant ? 1 : 0;
    const alias = food.representativeName
      ? spellingSimilarity(
          coreTarget.key,
          productTitle(food.representativeName).key,
        )
      : 0;
    return Math.round(
      500 * spelling +
        290 * words +
        90 * form +
        85 * variant +
        25 * alias +
        (described ? 10 : 0),
    );
  };
}

export function rankMealFoods(
  query: string,
  rows: readonly MealFoodSearchResult[],
) {
  const { title, label } = mealPackageSearchInput(query);
  const score = mealFoodProductScorer(title);
  const ranked = rows
    .map((result, order) => ({
      result,
      order,
      score: score(
        result.kind === 'public'
          ? result.food
          : {
              name: result.food.name,
              manufacturer: null,
              representativeName: null,
            },
      ),
    }))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  if (!label) return ranked;

  // Reorder only the slots for this verified product within an equal score.
  // An unrelated row at the same score keeps its original slot, and neither
  // a different package nor an unreported nutrient removes a candidate.
  type Ranked = (typeof ranked)[number];
  const cohorts = new Map<
    number,
    {
      slots: number[];
      fits: Ranked[];
      others: Ranked[];
    }
  >();
  for (const [index, row] of ranked.entries()) {
    if (
      row.result.kind !== 'public' ||
      !packageTitleMatches(title, row.result.food)
    )
      continue;
    const cohort = cohorts.get(row.score) ?? {
      slots: [],
      fits: [],
      others: [],
    };
    cohort.slots.push(index);
    (packageSizeMatches(label, row.result.food)
      ? cohort.fits
      : cohort.others
    ).push(row);
    cohorts.set(row.score, cohort);
  }
  for (const { slots, fits, others } of cohorts.values()) {
    if (!fits.length || !others.length) continue;
    const sameProduct = [...fits, ...others];
    slots.forEach((slot, index) => {
      ranked[slot] = sameProduct[index]!;
    });
  }
  return ranked;
}
