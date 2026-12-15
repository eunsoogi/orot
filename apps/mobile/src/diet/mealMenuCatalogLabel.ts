import { foodSearchName } from '../nutritionReference/foodSearchName';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';

export const productLabelHintSeparator = '\u001f';
export const ambiguousProductBrand = '!';

export const mealProductKey = (name: string) =>
  foodSearchName(name.replace(/[()[\]{}（）]/gu, ' '))
    .replace(/pepsi/gu, '펩시')
    .replace(/ottogi/gu, '오뚜기')
    .replace(/extrafizz/gu, '엑스트라피즈')
    .replace(/zero/gu, '제로')
    .replace(/lime|라임향/gu, '라임')
    .replace(/(?:무카페인|카페인프리|제로카페인|decaf)/gu, '디카페인')
    .replace(/(?:무설탕|제로슈거|제로슈가|제로sugar|sugarfree)/gu, '제로')
    .replace(/오징어젓갈/gu, '오징어젓');

const productVariants =
  /엑스트라피즈|디카페인|제로|라임|레몬|망고|체리|복숭아|피치|파인애플|모히토|바닐라|현미|흑미|잡곡|귀리|보리|곤약|찰밥/gu;
const variantKey = (key: string) =>
  [...new Set(key.match(productVariants))].sort().join(',');
const transformed =
  /젤리|사탕|시럽|빙과|쿠키|분말|powder|컵밥|볶음밥|비빔밥|덮밥/u;

/** Text that explicitly names a package brand constrains local nutrition identity. */
export function matchesMealProductLabel(
  name: string,
  brandName: string,
  food: NutritionReferenceFood,
) {
  const brand = mealProductKey(brandName);
  const wanted = mealProductKey(name);
  const item = mealProductKey(food.name);
  const manufacturer = (food.manufacturer ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/^(?:\(주\)|주식회사|유한회사)\s*/u, '')
    .replace(/\s*(?:\(주\)|주식회사|유한회사)$/u, '');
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
  const key = mealProductKey(name);
  if (/오징어젓갈/u.test(foodSearchName(name))) return ['오징어젓'];
  return key !== foodSearchName(name) ? [key] : [];
}

/** A factual reduced-sugar/caffeine variant must not borrow standard nutrition. */
export function matchesExplicitNutritionVariant(
  name: string,
  food: NutritionReferenceFood,
): boolean {
  const requested = mealProductKey(name);
  const catalog = mealProductKey(food.name);
  return ['제로', '디카페인'].every(
    variant => !requested.includes(variant) || catalog.includes(variant),
  );
}
