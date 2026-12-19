import { MEAL_LIMITS } from '@orot/domain';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  ambiguousProductBrand,
  mealProductKey,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import * as qualifier from './mealProductQualifier';

type Snack = {
  readonly family: string;
  readonly variant: string;
  readonly explicit: boolean;
  /** An input category repeated after the identified package name, not a flavor. */
  readonly repeatedCategory?: true;
};

const potatoChip = /^(포테도치|포테토치|포테도칩|포테토칩)/u;
const shrimpSnack = /^(새우깡)/u;
const original = /^(?:오리지널|오리지날|original|기본맛)$/u;
const spicyShrimp = /^(?:매운|매운맛)$/u;
function normalizeVariant(family: string, variant: string) {
  if (original.test(variant)) return '';
  return family === '새우깡' && spicyShrimp.test(variant) ? '매운' : variant;
}

const removeCompany = (value: string) =>
  mealProductKey(
    value.normalize('NFKC').replace(/\(주\)|주식회사|유한회사/gu, ''),
  );

export function snackName(name: string, aliases = true): Snack | undefined {
  const key = mealProductKey(name).replace(/^농심/u, '');
  const prefix = /^(.+?)새우깡$/u.exec(key)?.[1];
  if (prefix)
    return {
      family: '새우깡',
      variant: normalizeVariant('새우깡', prefix),
      explicit: true,
    };
  const match =
    (aliases ? potatoChip : /^(포테토칩)/u).exec(key) ?? shrimpSnack.exec(key);
  if (!match) return;
  const suffix = key.slice(match[0].length);
  const family = match[0] === '새우깡' ? '새우깡' : '포테토칩';
  return {
    family,
    variant: normalizeVariant(family, suffix),
    explicit: suffix.length > 0,
    ...(aliases && isSnackCategory(family, suffix)
      ? { repeatedCategory: true }
      : {}),
  };
}

/** Match a complete known category, never a substring of an unfamiliar flavor. */
export function isSnackCategory(family: string, text: string) {
  return (
    (family === '포테토칩' && text === '감자칩') ||
    (family === '새우깡' && text === '새우과자')
  );
}

/** Only same-package maker/product-kind annotations are not flavors.
 * Keep any unfamiliar remainder whole, including flavored chip descriptors. */
function corroboratingSnackQualifier(family: string, qualifier: string) {
  const descriptor = qualifier.replace(/^농심/u, '');
  return descriptor === '' || isSnackCategory(family, descriptor);
}

const categoryHint = (name: string, brand?: string) =>
  brand ? name + productLabelHintSeparator + brand : name;

function boundedHint(name: string, variant?: string, brand?: string) {
  const result = categoryHint(variant ? name + ' ' + variant : name, brand);
  return result.length <= MEAL_LIMITS.menuNameLength
    ? result
    : categoryHint(name, ambiguousProductBrand);
}

/** Preserve local-only variant evidence before admitting a repeated category. */
export function snackCategoryCatalogHint(
  name: string,
  brand: string | undefined,
  parts: readonly string[],
): string | undefined {
  const snack = snackName(name);
  if (!snack?.repeatedCategory || parts.length === 0) return;
  const variants = new Map<string, string>();
  for (const part of parts) {
    const key = qualifier.catalogQualifierProductKey(part);
    if (
      corroboratingSnackQualifier(snack.family, key) ||
      (brand && key === mealProductKey(brand))
    )
      continue;
    if (!qualifier.isCatalogQualifierText(part))
      return categoryHint(name, ambiguousProductBrand);
    variants.set(normalizeVariant(snack.family, key), part);
  }
  if (variants.size > 1) return categoryHint(name, ambiguousProductBrand);
  return boundedHint(name, variants.values().next().value, brand);
}

/** A repeated detection must not discard a flavor or forget conflicting labels. */
export function mergeRepeatedMenuCatalogHint(
  earlier: string,
  previous: string | undefined,
  current: string,
  next: string | undefined,
): string | undefined {
  const snack = snackName(earlier);
  if (!previous && !next) return;
  const [oldName = earlier, oldBrand] =
    previous?.split(productLabelHintSeparator) ?? [];
  const [newName = current, newBrand] =
    next?.split(productLabelHintSeparator) ?? [];
  const oldVariant = oldName.slice(earlier.length).trim();
  const newVariant = newName.slice(current.length).trim();
  const marked = [oldVariant, newVariant].some(qualifier.markedMealFlavorKey);
  if (!snack?.repeatedCategory && !marked) {
    if (!newBrand) return;
    const agreed =
      !oldBrand || mealProductKey(oldBrand) === mealProductKey(newBrand);
    return categoryHint(earlier, agreed ? newBrand : ambiguousProductBrand);
  }
  const variantKey = (text: string) =>
    normalizeVariant(
      snack?.family ?? '',
      qualifier.catalogQualifierProductKey(text),
    );
  if (
    oldBrand === ambiguousProductBrand ||
    newBrand === ambiguousProductBrand ||
    (oldBrand &&
      newBrand &&
      mealProductKey(oldBrand) !== mealProductKey(newBrand)) ||
    (oldVariant &&
      newVariant &&
      variantKey(oldVariant) !== variantKey(newVariant))
  )
    return categoryHint(earlier, ambiguousProductBrand);
  return boundedHint(earlier, oldVariant || newVariant, oldBrand ?? newBrand);
}

function matchesSnackBrand(brand: string, family: string) {
  const key = removeCompany(brand);
  if (key === '농심') return true;
  // Model annotations sometimes repeat the printed product instead of its
  // maker. Reuse the exact same-family OCR spelling rule, not a fuzzy match.
  const named = snackName(key);
  return named?.family === family && !named.explicit;
}

/** Query only known same-family packaging spellings; no global edit-distance
 * relaxation or brand/variant inferred from an unrelated snack. */
export function mealSnackCatalogQuery(
  name: string,
  requested: string,
): string | undefined {
  const base = snackName(name);
  if (!base) return;
  const detailed = snackName(requested);
  const qualifiedCategory =
    base.repeatedCategory && requested.startsWith(name + ' ')
      ? normalizeVariant(
          base.family,
          mealProductKey(requested.slice(name.length)),
        )
      : '';
  const variant = base.repeatedCategory
    ? qualifiedCategory
    : detailed?.family === base.family &&
        !base.explicit &&
        !corroboratingSnackQualifier(base.family, detailed.variant)
      ? detailed.variant
      : base.variant;
  if (
    base.family === '새우깡' &&
    (variant === '매운' || mealProductKey(name).endsWith('새우깡'))
  )
    return [variant, base.family].filter(Boolean).join(' ');
  return [
    base.family,
    variant || (base.family === '포테토칩' ? '오리지널' : ''),
  ]
    .filter(Boolean)
    .join(' ');
}

/** Only a known compatible family can supply a spelling fallback. */
export function compatibleMealSnackAlias(
  name: string,
  requested: string,
  producer?: string,
) {
  const base = snackName(name);
  if (!base || (producer && !matchesSnackBrand(producer, base.family))) return;
  const alias = mealSnackCatalogQuery(name, requested);
  const maker = producer && removeCompany(producer);
  return alias && maker === '농심' ? `${maker} ${alias}` : alias;
}

export function mealSnackAlternateQuery(query: string) {
  // Public rows can place this exact same flavor before or after the family.
  return mealProductKey(query) === '매운새우깡' ? '새우깡 매운맛' : undefined;
}

/** undefined = ordinary food; zero = a recognized package family whose real
 * processed row doesn't substantiate the requested product/variant. */
export function mealSnackCatalogScore(
  name: string,
  requested: string,
  brand: string | undefined,
  food: NutritionReferenceFood,
): number | undefined {
  const base = snackName(name);
  const query = mealSnackCatalogQuery(name, requested);
  if (!base || !query) return;
  const wanted = snackName(query);
  const actual = snackName(food.name, false);
  // Correct OCR only on input. A canonical catalog row must spell its
  // product family correctly and attest the manufacturer.
  if (
    food.kind !== 'processed' ||
    !wanted ||
    wanted.family !== actual?.family ||
    wanted.variant !== actual.variant ||
    removeCompany(food.manufacturer ?? '') !== '농심'
  )
    return 0;
  if (brand && !matchesSnackBrand(brand, wanted.family)) return 0;
  const label = mealProductKey(food.name).replace(/^농심/u, '');
  // An explicit Original label supplies the same ordinary family, and wins
  // over an unqualified duplicate; no other suffix can be silently substituted.
  return !wanted.variant && original.test(label.slice(wanted.family.length))
    ? 125
    : 122;
}

/** Broad snack descriptions are legitimate food names, but cannot assert an
 * unspecified manufacturer/packaged variety. The local exact unbranded row,
 * when present, is usable; else a package's explicit label must match. */
export function isGenericPackagedSnack(name: string) {
  return /^(?:콘|옥수수|감자|고구마|곡물|쌀|현미|크림|초코|새우|치즈)?(?:스낵|스넥|과자|칩|비스킷|크래커|팝콘|젤리|사탕)$/u.test(
    mealProductKey(name),
  );
}
