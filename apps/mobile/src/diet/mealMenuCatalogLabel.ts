import { foodSearchName } from '../nutritionReference/foodSearchName';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { conflictsPrintedProductSigns } from './mealMenuCatalogPrintedNutrition';
import { mealLexicalSpelling } from './mealProductLexicalSpelling';
import {
  literalRetailForm,
  retailTitleParts,
  withoutRetailPackageSyntax,
} from './mealMenuRetailIdentity';

export const productLabelHintSeparator = '\u001f';
export const ambiguousProductBrand = '!';

const normalizedManufacturerLabel = (value: string) =>
  value
    .normalize('NFKC')
    .trim()
    .replace(/^(?:\(주\)|주식회사|유한회사)\s*/u, '')
    .replace(/\s*(?:\(주\)|주식회사|유한회사)$/u, '');

/** Legal abbreviations are source decoration. Remove them before removing brackets. */
export const manualMealManufacturerTitle = (value: string) =>
  normalizedManufacturerLabel(value).replace(/^\(유\)\s*|\s*\(유\)$/gu, '');

export const manualMealManufacturerKey = (value: string) =>
  mealProductKey(manualMealManufacturerTitle(value));

export const mealProductKey = (name: string) =>
  foodSearchName(name.replace(/[()[\]{}（）]/gu, ' '))
    .replace(/pepsi/gu, '펩시')
    .replace(/ottogi/gu, '오뚜기')
    .replace(/extrafizz/gu, '엑스트라피즈')
    .replace(/zero/gu, '제로')
    .replace(/lime|라임향/gu, '라임')
    .replace(/(?:무카페인|카페인프리|제로카페인|decaf)/gu, '디카페인')
    .replace(/(?:무설탕|제로슈거|제로슈가|제로sugar|sugarfree)/gu, '제로')
    .replaceAll(...mealLexicalSpelling.replacement);

const productVariants =
  /엑스트라피즈|디카페인|제로|라임|레몬|망고|체리|복숭아|피치|파인애플|모히토|바닐라|현미|흑미|잡곡|귀리|보리|곤약|찰밥/gu;
export const variantKey = (key: string) =>
  [...new Set(key.match(productVariants))].sort().join(',');

/** Broader only when detecting conflicting package evidence. Do not use to
 * identify a product or equate branded variants for nutrition. */
export const mealProductFamilyKey = (name: string) =>
  mealProductKey(name).replace(productVariants, '');

/** A known factual variant can distinguish two observed names even if All
 * yields the same nearby catalog row. This is a display identity, not a
 * condition for the row's source or nutrient eligibility. */
export function distinctMealCatalogVariants(left: string, right: string) {
  return (
    mealProductFamilyKey(left) === mealProductFamilyKey(right) &&
    variantKey(mealProductKey(left)) !== variantKey(mealProductKey(right))
  );
}

/** Extra product-label probes are worthwhile only with an explicit variant witness. */
export const hasManualMealProductVariant = (value: string) =>
  variantKey(mealProductKey(value)) !== '';

const transformed =
  /젤리|사탕|시럽|빙과|쿠키|분말|powder|컵밥|볶음밥|비빔밥|덮밥/u;

const terminalTransformed = new RegExp(
  `(?:${transformed.source}|캔디|candy)$`,
  'u',
);

/** Literal source form is a ranking signal, not an eligibility rule. */
export function mealCatalogFoodForm(title: string) {
  const explicit = literalRetailForm(title);
  if (explicit) return explicit;
  const { main } = retailTitleParts(withoutRetailPackageSyntax(title));
  const form = mealProductKey(withoutRetailPackageSyntax(main)).match(
    terminalTransformed,
  )?.[0];
  return form === '캔디' || form === 'candy' ? '사탕' : form;
}
export const differsInCatalogFoodForm = (observed: string, catalog: string) =>
  mealCatalogFoodForm(observed) !== mealCatalogFoodForm(catalog);

/** Text that explicitly names a package brand constrains local nutrition identity. */
export function matchesMealProductLabel(
  name: string,
  brandName: string,
  food: NutritionReferenceFood,
) {
  const brand = mealProductKey(brandName);
  const wanted = mealProductKey(name);
  const item = mealProductKey(food.name);
  const manufacturer = normalizedManufacturerLabel(food.manufacturer ?? '');
  const hasBrandToken = (value: string) =>
    value
      .match(/[\p{L}\p{N}]+/gu)
      ?.some(part => mealProductKey(part) === brand);
  const labelInProduct = hasBrandToken(food.name);
  const plainLabel =
    wanted === brand &&
    /^(?:콜라|cola)$/u.test(item.slice(brand.length)) &&
    item.startsWith(brand);
  const identicalLabel = item === wanted && hasBrandToken(name);
  if (
    brand.length < 2 ||
    (!labelInProduct &&
      !plainLabel &&
      !identicalLabel &&
      mealProductKey(manufacturer) !== brand)
  )
    return false;
  if (variantKey(wanted) !== variantKey(item)) return false;
  const wantedForm = wanted.match(transformed)?.[0];
  const itemForm = item.match(transformed)?.[0];
  return wantedForm === itemForm;
}

export function mealCatalogLabelQueries(name: string): readonly string[] {
  const query = foodSearchName(name);
  const key = mealLexicalSpelling.hint(query) ?? mealProductKey(name);
  return key !== query ? [key] : [];
}

/** Standard and factual reduced-sugar/caffeine variants cannot share nutrition. */
export function matchesExplicitNutritionVariant(
  name: string,
  food: NutritionReferenceFood,
): boolean {
  const requested = mealProductKey(name);
  const catalog = mealProductKey(food.name);
  return ['제로', '디카페인'].every(
    variant => requested.includes(variant) === catalog.includes(variant),
  );
}

// Package sizes identify retail variants, not the underlying preparation.
export const manualMealProductIdentity = (value: string) =>
  mealProductKey(value).replace(/\d+(?:ml|l|g|kg)$/u, '');

const preparationSuffix =
  /(?:볶음밥|비빔밥|덮밥|김밥|찌개|전골|구이|튀김|샐러드|아메리카노|에스프레소|조림|볶음|무침|스튜|라떼|죽|국|탕|찜|빵)$/u;
const preparationDetails =
  /(?:가정식|순한맛|매운맛|기본맛|보통맛|냉동|냉장|조리|포장)+$/u;

// A serving suffix is syntax, not part of the preparation. Keep the original
// package/serving fields for ranking, display and citation; remove it only here.
const preparationPortion =
  /\s*(?:\d+(?:[.,]\d+)?\s*(?:ml|kg|l|g|인분|팩|봉|그릇|잔|개)|(?:한|두|세|네)\s*(?:팩|봉|그릇|잔|개))\s*$/iu;

function preparationCore(term: string): string {
  let name = manualMealProductIdentity(term);
  // A label can stack serving and preparation details in either order.
  // Each iteration removes a recognized nonempty suffix, or stops.
  for (;;) {
    const stripped = name
      .replace(preparationPortion, '')
      .replace(preparationDetails, '');
    if (stripped === name) return name;
    name = stripped;
  }
}

function knownPreparations(name: string) {
  const prepared = name.normalize('NFKC').replace(preparationPortion, '');
  const terms = prepared.match(/[\p{L}\p{N}]+/gu) ?? [];
  const paired = terms.flatMap((term, index) =>
    index > 0 && term.match(preparationSuffix)?.[0] === term
      ? [terms[index - 1]! + term]
      : [],
  );
  return [prepared, ...terms, ...paired].flatMap(term => {
    const core = preparationCore(term);
    const form = core.match(preparationSuffix)?.[0];
    return form && core.length > form.length
      ? [{ stem: core.slice(0, -form.length), form }]
      : [];
  });
}

/** Details and package sizes do not change a recognized preparation. Compare
 * the same dish stem, not an incidental suffix in another word or producer. */
function matchesManualPreparation(requested: string, offered: string): boolean {
  const actual = knownPreparations(offered);
  return !knownPreparations(requested).some(wanted =>
    actual.some(item => wanted.stem === item.stem && wanted.form !== item.form),
  );
}

/** Manual suggestions preserve requested flavor and preparation; existing exact
 * search results and photo matching keep their own established rules. */
export function matchesManualCatalogVariant(
  name: string,
  food: NutritionReferenceFood,
) {
  const query = mealProductKey(name);
  const label = mealProductKey(food.name);
  const explicit = variantKey(query);
  if (explicit && explicit !== variantKey(label)) return false;
  if (!matchesManualPreparation(name, food.name)) return false;
  const cold = /아이스(?!크림)|냉커피|iced|iceamericano|americanoice/u;
  const hot = /따뜻한|핫|온커피|hot/u;
  return (
    matchesExplicitNutritionVariant(name, food) &&
    (!cold.test(query) || cold.test(label)) &&
    (!hot.test(query) || hot.test(label))
  );
}

const flavorMarker = /맛|향|풍미|flavou?r(?:ed)?/u;
const carrierForms = [
  /젤리|jelly|gummy|gummies/u,
  /사탕|캔디|candy/u,
  /시럽|syrup/u,
  /빙과/u,
  /쿠키|cookie/u,
  /분말|powder/u,
] as const;

/** A named flavor (including an official representative alias) is not the
 * food that carries it. Manual discovery remains free to show related items. */
export function matchesAutomaticFoodIdentity(
  name: string,
  food: NutritionReferenceFood,
  request = name,
) {
  const wanted = mealProductKey(name);
  const offered = mealProductKey(food.name);
  if (
    conflictsPrintedProductSigns(
      name,
      food.name,
      manualMealManufacturerKey(food.manufacturer ?? ''),
    )
  )
    return false;
  // A catalog representative (or a manufacturer) cannot make a literal
  // processed carrier into its flavor ingredient. Counts and measures are
  // syntax only here; the source title and portion fields remain intact.
  const requestedForm = literalRetailForm(name) ?? literalRetailForm(request);
  const offeredForm = literalRetailForm(food.name);
  // A complete literal name may flatten a balanced source descriptor. A
  // partial alias or a contrary explicit form cannot supply that identity.
  if (wanted === offered && !requestedForm) return true;
  if ((requestedForm === 'jelly') !== (offeredForm === 'jelly')) return false;
  if (!wanted || wanted === offered) return true;
  const marker = flavorMarker.exec(offered);
  if (!marker) return true;
  const carrier = offered.slice(marker.index + marker[0].length);
  return !carrierForms.some(form => form.test(carrier) && !form.test(wanted));
}
