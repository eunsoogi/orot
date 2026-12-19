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

import { equivalentMealFlavorComposition } from './mealProductQualifier';
import {
  completeNamedProductWords,
  declaredManufacturerAlias,
} from './mealFoodProductTermEvidence';

type Product = Pick<
  NutritionReferenceFood,
  'name' | 'manufacturer' | 'representativeName'
> &
  Partial<Pick<NutritionReferenceFood, 'kind'>>;

const productMarks = /([+-]|(?<=\d)[.,](?=\d))/gu;
const separator = /[^\p{L}\p{N}]/u;

function productTitle(name: string) {
  const title = withoutRetailPackageSyntax(name, true);
  return {
    key: printedRetailTitleKey(title)
      .split(productMarks)
      .map(part =>
        separator.test(part) && part.length === 1 ? part : mealProductKey(part),
      )
      .join(''),
    words: (title.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [])
      .map(mealProductKey)
      .filter(Boolean),
    form: mealCatalogFoodForm(name) ?? foodForm(mealProductKey(title)),
    variant: variantKey(mealProductKey(name)),
  };
}

function afterNamedManufacturer(
  title: ReturnType<typeof productTitle>,
  maker: string,
) {
  if (!maker) return;
  for (let span = 1; span < title.words.length; span++) {
    if (title.words.slice(0, span).join('') === maker)
      return {
        ...title,
        key: title.key.slice(maker.length),
        words: title.words.slice(span),
      };
    if (title.words.slice(-span).join('') === maker)
      return {
        ...title,
        key: title.key.slice(0, -maker.length),
        words: title.words.slice(0, -span),
      };
  }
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
    const maker = manualMealManufacturerKey(food.manufacturer ?? '');
    const described =
      afterNamedManufacturer(wanted, maker) ??
      (knownMaker?.manufacturer === maker
        ? afterNamedManufacturer(
            wanted,
            declaredManufacturerAlias(wanted.words, knownMaker.product) ?? '',
          )
        : undefined);
    // Registered producer metadata matters only when named in the query.
    // Legal aliases remain equal, as do same-title rows with no named maker.
    if (wanted.key && wanted.key === offered.key)
      return 10000 + (described ? 10 : 0);
    const unbranded = afterNamedManufacturer(offered, maker);
    const target = described ?? wanted;
    const named = unbranded ?? offered;
    if (target.key && target.key === named.key) return described ? 9950 : 9900;
    if (equivalentMealFlavorComposition(target, named))
      return described ? 9940 : 9890;
    // A named maker can corroborate a complete product phrase, not erase a
    // variant or mark. A verified prepared family can corroborate the whole
    // lexical stem even when the published title includes a preparation detail.
    const namedWords = described && completeNamedProductWords(target, named);
    const phrase = namedWords ? spellingSimilarity(target.key, namedWords) : 0;
    const family =
      food.kind &&
      food.representativeName &&
      matchesManualRepresentativeFamily(query, { ...food, kind: food.kind })
        ? spellingSimilarity(
            target.key,
            mealProductKey(food.representativeName),
          )
        : 0;
    const spelling = Math.max(
      spellingSimilarity(target.key, named.key),
      phrase,
      family,
    );
    const words = Math.max(tokenOverlap(target.words, named.words), phrase);
    const form =
      target.form || named.form ? (target.form === named.form ? 1 : 0) : 1;
    const variant = target.variant === named.variant ? 1 : 0;
    const alias = food.representativeName
      ? spellingSimilarity(
          target.key,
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
