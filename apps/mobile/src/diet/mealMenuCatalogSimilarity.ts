import { foodSearchName } from '../nutritionReference/foodSearchName';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';

import {
  mealCatalogLabelQueries,
  mealProductKey,
} from './mealMenuCatalogLabel';

const MAX_QUERY_VARIANTS = 5;
const MIN_SCORE = 65;

const words = (name: string) =>
  name.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
const foodKey = (name: string) =>
  foodSearchName(words(name).join(' ')).replace(/오징어젓갈/gu, '오징어젓');
const formModifiers = /(?:소스|드레싱)\s*별도/gu;
const weakWord =
  /^(?:아이스|차가운|핫|따뜻한|오트|바닐라|초코|스페셜|카페|iced|ice|hot)$/u;

const forms = [
  ['dessert', /아이스크림|빙과|빙수|케이크|푸딩|쿠키|icecream|dessert/u],
  ['sauce', /드레싱|시럽|소스|syrup|dressing|sauce/u],
  ['powder', /타먹는커피|커피믹스|분말|파우더|powder|coffeemix/u],
  ['roll', /김밥|kimbap|gimbap/u],
  ['salad', /샐러드|salad/u],
  [
    'coffee',
    /커피|아메리카노|에스프레소|라떼|coffee|americano|espresso|latte/u,
  ],
  ['tea', /녹차|홍차|말차|밀크티|아이스티|herbaltea|blacktea/u],
  ['juice', /주스|쥬스|juice/u],
  ['soup', /찌개|스튜|전골|soup|stew|국$|탕$/u],
  ['rice', /비빔밥|볶음밥|덮밥|공기밥|밥$/u],
] as const;

const foodForm = (text: string) =>
  forms.find(([, identify]) =>
    identify.test(text.replace(/소스별도|무설탕/gu, '')),
  )?.[0];
const soupStem = (text: string) =>
  foodForm(text) === 'soup' ? text.replace(/(?:찌개|국|탕|전골)$/u, '') : '';
const coffeeStyle = (text: string) =>
  /아메리카노|americano/u.test(text)
    ? 'americano'
    : /에스프레소|espresso/u.test(text)
      ? 'espresso'
      : /라떼|latte/u.test(text)
        ? 'latte'
        : undefined;

function conflicts(wanted: string, candidate: string) {
  const left = foodForm(wanted);
  const right = foodForm(candidate);
  if (left && right && left !== right) return true;
  if (left !== 'coffee' || right !== 'coffee') return false;
  const requestedStyle = coffeeStyle(wanted);
  const offeredStyle = coffeeStyle(candidate);
  if (
    !requestedStyle &&
    offeredStyle &&
    /^(?:아이스커피|커피아이스|냉커피|icedcoffee|coffeeiced|icecoffee)/u.test(
      wanted,
    )
  )
    return true;
  return Boolean(
    requestedStyle && offeredStyle && requestedStyle !== offeredStyle,
  );
}

function distance(left: string, right: string) {
  const a = [...left.normalize('NFD')];
  const b = [...right.normalize('NFD')];
  let row = b.map((_, i) => i + 1);
  row.unshift(0);
  for (const [i, char] of a.entries()) {
    const next = [i + 1];
    for (const [j, other] of b.entries())
      next.push(
        Math.min(
          next[j]! + 1,
          row[j + 1]! + 1,
          row[j]! + Number(char !== other),
        ),
      );
    row = next;
  }
  return row.at(-1)!;
}

/** A compact Korean compound can contain the same complete reordered tokens
 * as an annotated source name; consume every token, never a partial overlap. */
function hasAllTerms(joined: string, terms: readonly string[]): boolean {
  if (terms.length < 2 || terms.some(term => term.length < 2)) return false;
  let remaining = joined;
  for (const term of [...terms].sort((a, b) => b.length - a.length)) {
    if (!remaining.includes(term)) return false;
    remaining = remaining.replace(term, ' ');
  }
  return remaining.trim() === '';
}

function namesScore(left: string, right: string): number {
  const a = foodKey(left);
  const b = foodKey(right);
  if (!a || !b || conflicts(a, b)) return 0;
  if (a === b || mealProductKey(left) === mealProductKey(right)) return 115;
  if (
    foodKey(left.replace(formModifiers, '')) ===
    foodKey(right.replace(formModifiers, ''))
  )
    return 108;
  const leftTerms = words(left).map(foodKey);
  const rightTerms = words(right).map(foodKey);
  const aWords = [...leftTerms].sort().join('|');
  const bWords = [...rightTerms].sort().join('|');
  if (
    (aWords.includes('|') && aWords === bWords) ||
    (leftTerms.length === 1 && hasAllTerms(a, rightTerms)) ||
    (rightTerms.length === 1 && hasAllTerms(b, leftTerms))
  )
    return 105;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const ratio = short.length / long.length;
  const longTerms = a.length <= b.length ? rightTerms : leftTerms;
  const isWord = longTerms.includes(short);
  // A suffix/prefix may belong to one complete word or adjacent whole
  // tokens, but a fragment across a word boundary is not a dish name.
  const supportedSpan = longTerms.some((term, index) => {
    if (term.includes(short)) return true;
    for (
      let span = term, i = index + 1;
      span.length < short.length && i < longTerms.length;
      i++
    ) {
      span += longTerms[i]!;
      if (span === short) return true;
    }
    return false;
  });
  if (short.length >= 2 && supportedSpan && (ratio >= 0.4 || isWord))
    return Math.max(isWord ? 73 : 0, 65 + 30 * ratio);
  const leftStem = soupStem(short);
  const rightStem = soupStem(long);
  // A specific same-form base can surface a relevant neighboring catalog
  // soup. Generic form alone or an incidental ingredient token cannot.
  if (leftStem.length >= 2 && rightStem.endsWith(leftStem)) return 84;
  const sameForm = foodForm(a) && foodForm(a) === foodForm(b);
  if (
    leftTerms.some(
      term =>
        !weakWord.test(term) &&
        (term.length >= 3 || (sameForm && term.length >= 2)) &&
        rightTerms.includes(term),
    )
  )
    return 76;
  // One of the two syllables of a short name must agree exactly, and the
  // other may differ by one jamo, not an entire unrelated syllable.
  if (
    short.length === 2 &&
    long.length === 2 &&
    (short[0] === long[0] || short[1] === long[1]) &&
    distance(short, long) === 1
  )
    return 88;
  const span = Math.max(
    short.normalize('NFD').length,
    long.normalize('NFD').length,
  );
  const edits =
    short.length >= 3 && ratio >= 0.7 ? distance(short, long) : Infinity;
  return edits <= 2 && edits / span <= 0.24 ? 85 - edits * 5 : 0;
}

/** The public name query ignores brackets; keep every modifier when comparing
 * identities, and never let a broad category alone produce a match. */
export function catalogSimilarity(name: string, food: NutritionReferenceFood) {
  const wanted = foodKey(name);
  const item = foodKey(food.name);
  const representative = food.representativeName
    ? foodKey(food.representativeName)
    : '';
  const category = food.category ? foodKey(food.category) : '';
  const wantedForm = foodForm(wanted);
  const itemForm =
    foodForm(item) ?? foodForm(representative) ?? foodForm(category);
  if (wantedForm === 'soup' && !itemForm && wanted !== item) return 0;
  // A partially matching word alone can't turn a name with no supported
  // food-form signal into a cookie, powder, sauce or other transformed food.
  if (
    wanted !== item &&
    !wantedForm &&
    (itemForm === 'dessert' ||
      itemForm === 'powder' ||
      itemForm === 'sauce' ||
      itemForm === 'juice')
  )
    return 0;
  if (
    item.includes(wanted + '용') ||
    conflicts(wanted, item) ||
    (!foodForm(item) && conflicts(wanted, representative)) ||
    conflicts(wanted, category)
  )
    return 0;
  const brand = food.manufacturer ? foodKey(food.manufacturer) : '';
  const branded = !!brand && wanted.includes(brand);
  const withoutBrand =
    brand && item.includes(brand) ? item.replace(brand, '') : item;
  const score = Math.max(
    namesScore(name, food.name),
    brand ? namesScore(wanted, withoutBrand) - 2 : 0,
    food.representativeName
      ? namesScore(name, food.representativeName) - 13
      : 0,
    branded ? namesScore(wanted.replace(brand, ''), withoutBrand) : 0,
  );
  if (score < MIN_SCORE || (brand && !branded && score < 88)) return 0;
  // A close unbranded reference is preferable to an unknown café or brand.
  return score + (branded ? 10 : brand ? -14 : 4);
}

export function catalogQueries(name: string): readonly string[] {
  const key = foodKey(name);
  const tokens = words(name);
  // Extra lookups exist only to rescue close candidates from the same indexed
  // search. No unbounded catalog scan, account data, or network is involved.
  const hints = [
    ...mealCatalogLabelQueries(name),
    ...(soupStem(key).length >= 2 ? [soupStem(key)] : []),
    ...tokens.filter(word => word.length >= 2).reverse(),
    ...(key.length >= 4 ? [key.slice(-2), key.slice(-3), key.slice(0, 2)] : []),
    ...(key.length === 2 && /^[가-힣]{2}$/u.test(key) ? [...key] : []),
    ...(key.length === 3
      ? [key.slice(-2), key.slice(0, 2), key.slice(0, 1)]
      : []),
  ];
  const seen = new Set([foodSearchName(name)]);
  return [
    name,
    ...hints.filter(hint => {
      const query = foodSearchName(hint);
      if (!query || seen.has(query)) return false;
      seen.add(query);
      return true;
    }),
  ].slice(0, MAX_QUERY_VARIANTS);
}
