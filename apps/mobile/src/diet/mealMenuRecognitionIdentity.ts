import {
  hasSpacedRetailDecimalSeries,
  isDeclaredRetailJelly,
  literalRetailForm,
  menuDescriptionComma,
  retailTitleParts,
  withoutRetailPackageSyntax,
} from './mealMenuRetailIdentity';

import { isLiteralMealFlavorQualifier } from './mealProductQualifier';

const PROMOTION =
  /\s+(?:[&|/–—-]\s*)?(?:열량|칼로리|당류?|나트륨)\s*(?:함량\s*)?(?:감소|절감|다운)(?=\s|\d|$)/iu;
const INGREDIENT_SEPARATOR = new RegExp(
  String.raw`\s*(?:${menuDescriptionComma}|[;；])\s*`,
  'u',
);
const FINISHED_DISH =
  /(?:국수|찌개|스튜|국|탕|전골|덮밥|비빔밥|볶음밥|김밥|잡곡밥|공기밥|볶음|조림|구이|찜|무침|젓갈|젓|전|샐러드)$/u;

/**
 * A trailing amount such as "450kcal", "200 g", "1인분" or "약 300칼로리". A bare
 * number counts only after a space, so a name ending in digits ("비타500") stays whole.
 */
const TRAILING_AMOUNT =
  /(?:\s*(?:약\s*)?\p{Nd}[\p{Nd}.,．，]*\s*(?:[kｋ]?[cｃ][aａ][lｌ]|칼로리|킬로칼로리|[kｋmｍ]?[gｇ]|[mｍ]?[lｌ]|[㎉㎈㎏㎎㎖]|그램|인분|개|컵|접시|그릇|조각|[%％])|\s+(?:약\s*)?\p{Nd}[\p{Nd}.,．，]*)\s*$/iu;
/** A names-only response cannot supply consumption. A unitless decimal
 * with an explicit series letter remains part of the detected literal title. */
export function withoutMenuRecognitionAmount(line: string, keepSeries = false) {
  return keepSeries && hasSpacedRetailDecimalSeries(line)
    ? line
    : line.replace(TRAILING_AMOUNT, '');
}

export function stripMenuPromotion(line: string): string {
  // A short serial-like product code may print a spaced hyphen. Keep it
  // attached before the ordinary parser treats separated dashes as prose.
  const title = line.replace(
    /^((?:\p{L}{2,20}\s+)?\p{L}+(?:['’]\p{L}+)*\d+\s+[a-z])\s+([-‐‑−])\s+([a-z])(?=\s*(?:\d|$))/iu,
    '$1$2$3',
  );
  return title.split(PROMOTION, 1)[0]?.trim() ?? '';
}

/** Keep a complete prepared-food head, never invent dishes from ingredients. */
export function headOfMenuName(name: string, bracketed: RegExp): string {
  const [head = '', ...ingredients] = name.split(INGREDIENT_SEPARATOR);
  if (!ingredients.length) return head;
  if (
    !FINISHED_DISH.test(head.replace(bracketed, '').trim()) ||
    ingredients.some(piece => FINISHED_DISH.test(piece))
  )
    return '';
  return head;
}

const PRINTED_VARIANT =
  /^(?:제로(?:[ -]?(?:슈가|슈거|sugar))?|무설탕|무카페인|디카페인|라임향?|레몬향?|zero(?:[ -]sugar)?|sugar[ -]?free|decaf)$/iu;

/** Keep an apparent factual label as identity, not a recipe or marketing hint. */
export function keepPrintedMenuVariants(line: string): string {
  const shrimp = /^(?:농심\s*)?새우깡\s*(?=[[（(–—-])/u.test(line);
  const potato =
    /^(?:농심\s*)?포테(?:토칩|도치|토치|도칩)\s*(?=[[（(–—-])/u.test(line);
  const form = literalRetailForm(line);
  const printed = (word: string) =>
    PRINTED_VARIANT.test(word) ||
    (form === 'jelly' && isDeclaredRetailJelly(word)) ||
    (shrimp && /^(?:매운|매운맛)$/u.test(word)) ||
    (potato && /^(?:오리지널|오리지날|original)$/iu.test(word));
  return line
    .replace(
      /\(([^()]+)\)|（([^（）]+)）|\[([^[\]]+)\]/gu,
      (
        label,
        round: string | undefined,
        wide: string | undefined,
        square: string | undefined,
      ) => {
        const word = (round ?? wide ?? square ?? '').trim();
        return printed(word) ? ` ${word} ` : label;
      },
    )
    .replace(/\s+[-–—]\s+([^:]+)$/u, (label, ending: string) =>
      printed(ending.trim()) ? ` ${ending.trim()}` : label,
    );
}

/** Keep a short complete terminal qualifier in the structured branded claim.
 * It is only a request until the current photo corroborates the whole title. */
export function brandedRetailTitle(
  title: string,
  original: string,
  hints: readonly string[],
) {
  const qualifier = retailTitleParts(
    withoutRetailPackageSyntax(original, true),
  ).terminalQualifier?.trim();
  return qualifier &&
    hints.includes(qualifier) &&
    (literalRetailForm(title) === 'jelly' ||
      isLiteralMealFlavorQualifier(qualifier))
    ? title + ' ' + qualifier
    : title;
}
