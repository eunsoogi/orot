import { MEAL_LIMITS } from '@orot/domain';
import {
  brandedRetailTitle,
  headOfMenuName,
  keepPrintedMenuVariants,
  stripMenuPromotion,
} from './mealMenuRecognitionIdentity';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { recognizedMenuNames } from './mealRecognizedSnackAliases';
import {
  isPrintedMenuInitialism,
  menuDescriptionComma,
  startsMenuProse,
} from './mealMenuRetailIdentity';
import {
  mergeRepeatedMenuCatalogHint,
  snackCategoryCatalogHint,
} from './mealSnackCatalogIdentity';

/**
 * The fixed instruction sent with meal photos. It is the whole text of the request:
 * no meal time, slot, party size, existing menu, health record or earlier
 * conversation is ever added (privacy boundary of the meal menu lookup). It asks for
 * food names only; calories, nutrients, amounts and judgments are neither requested
 * nor stored from the model. Reference nutrition is looked up locally afterward.
 */
export const MEAL_MENU_RECOGNITION_PROMPT = [
  '사진에 보이는 음식의 이름만 한 줄에 하나씩 적어 주세요.',
  '한 줄에는 완성된 음식 또는 포장 제품 하나의 이름만 적으세요. 알아볼 수 있으면 국·반찬·음료 대신 순두부찌개나 잡곡밥처럼 구체적인 이름을 쓰되, 사진으로 확인할 수 없는 음식은 추측하지 마세요. 재료 목록이나 사진 속 글 전체를 옮기지 마세요.',
  '포장 글자가 읽히면 브랜드·제품명과 읽히는 맛 또는 제로 같은 변형을 이름에 함께 적어 주세요. 이때만 브랜드와 제품명을 띄어 쓰고 이름 뒤에 [상표=브랜드]를 붙이세요. 할인, 함량 감소, 용량, 광고 문구는 제품명이 아닙니다. 보이지 않는 상표나 제품 변형은 추측하지 마세요.',
  '최대 8개까지 적어 주세요.',
  '번호, 설명, 열량, 영양성분, 양, 평가는 적지 마세요.',
  "음식이 보이지 않으면 '없음'이라고만 적어 주세요.",
].join('\n');
/** At most this many names are accepted from one reply. */
export const MEAL_MENU_RECOGNITION_MAX_NAMES = 8;
export type MealMenuRecognitionParse =
  | {
      readonly status: 'names';
      readonly names: readonly string[];
      /** Local-only recipe hints keyed by the unchanged detected menu name. */
      readonly catalogHints?: Readonly<Record<string, string>>;
    }
  /** Empty answer, refusal, "none", or only prose. */
  | { readonly status: 'not_found' }
  /** Lines were present but none had the expected one-name shape. */
  | { readonly status: 'invalid_response' };
const NONE_ANSWERS = new Set([
  '없음',
  '없습니다',
  '없어요',
  'none',
  'n/a',
  '-',
]);
const LIST_MARKER =
  /^\s*(?:[-*•·∙◦▪●○]+|\(?\d{1,2}[.)．、:]|\d{1,2}\s+(?=\D))\s*/u;
/** Anything after these separators is a description, amount or judgment, not the name. */
const DESCRIPTION_SEPARATOR = new RegExp(
  String.raw`\s+[-–—|/]\s+|\s*[:：|\t]\s*|${menuDescriptionComma}\s*(?=.*\p{Nd})`,
  'u',
);
const BRACKETED = /\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}|（[^（）]*）/gu;
/**
 * A trailing amount such as "450kcal", "200 g", "1인분" or "약 300칼로리". A bare
 * number counts only after a space, so a name ending in digits ("비타500") stays whole.
 */
const TRAILING_AMOUNT =
  /(?:\s*(?:약\s*)?\p{Nd}[\p{Nd}.,．，]*\s*(?:[kｋ]?[cｃ][aａ][lｌ]|칼로리|킬로칼로리|[kｋmｍ]?[gｇ]|[mｍ]?[lｌ]|[㎉㎈㎏㎎㎖]|그램|인분|개|컵|접시|그릇|조각|[%％])|\s+(?:약\s*)?\p{Nd}[\p{Nd}.,．，]*)\s*$/iu;
/** Explicit nutrient commentary after a separator is not a recipe ingredient.
 * Only the complete label-and-value/judgment form qualifies. */
const NUTRIENT_COMMENT =
  /^(?:열량|칼로리|나트륨|탄수화물|단백질|지방|당류)\s*(?:함량\s*)?(?:높음|낮음|많음|적음|보통|(?:약\s*)?\d[\d.,]*\s*(?:kcal|cal|킬로칼로리|칼로리|g|mg|그램|%))$/iu;
/** An introduction such as "사진 속 음식:" or "Here are the foods:" heads a list. */
const HEADING = /[:：]\s*$/u;
/** Polite or plain Korean sentence endings mark prose, a refusal or an explanation. */
const KOREAN_SENTENCE_ENDING =
  /(?:습니다|니다|어요|아요|에요|예요|해요|세요|네요|군요|어서|지만)[.!?。！？…~]*\s*$/u;
const SENTENCE_PUNCTUATION = /[.!?。！？…]\s*$/u;
const HAS_LETTER = /\p{L}/u;
/** Markup or data structure characters never belong to a food name. */
const STRUCTURE = /[{}[\]<>=#"\\]/u;

const stripQuotes = (value: string) =>
  value.replace(/^["'“”‘’`*_]+|["'“”‘’`*_]+$/gu, '').trim();

/**
 * A reply written as JSON (one line or spread over lines) gives its string values in
 * order: an array of names, or an object with a menu field. Other fields may
 * carry metadata such as a status. Non-JSON replies are read line by line.
 */
function jsonLines(reply: string): string[] | null {
  const body = reply.trim();
  if (!/^[[{]/u.test(body)) return null;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  let values: unknown[];
  if (Array.isArray(value)) values = value;
  else if (value && typeof value === 'object') {
    const menuFields = Object.entries(value).filter(
      ([key]) => key === 'menus' || key === 'menu',
    );
    if (!menuFields.length) return ['{}'];
    values = menuFields.flatMap(([, items]) => items);
  } else return ['{}'];
  // Values that are not strings stay as structure, so the reply is a format error.
  return values.map(item => (typeof item === 'string' ? item : '{}'));
}
/** Classifies one line as a food name, prose, or neither. */
function readLine(
  raw: string,
):
  | { kind: 'name'; name: string; catalogHint?: string }
  | { kind: 'prose' }
  | { kind: 'other' } {
  const annotated = stripQuotes(
    raw
      .replace(LIST_MARKER, '')
      .trim()
      .replace(/[,;]+$/u, ''),
  );
  if (annotated.includes(productLabelHintSeparator)) return { kind: 'other' };
  const product = /\s*\[상표=([\p{L}\p{N}][\p{L}\p{N} .&-]{0,23})\]\s*$/u.exec(
    annotated,
  );
  const line = product
    ? annotated.slice(0, product.index).trimEnd()
    : annotated;
  if (!line) return { kind: 'other' };
  if (NONE_ANSWERS.has(line.toLowerCase())) return { kind: 'prose' };
  if (HEADING.test(line) || startsMenuProse(line)) return { kind: 'prose' };
  // Markup or JSON structure left on the line (a key, a bracket) is never a name.
  if (STRUCTURE.test(line.replace(BRACKETED, ' '))) return { kind: 'other' };
  const brand = product?.[1]?.trim();
  const words = line.split(/\s+/u).length;
  if (
    KOREAN_SENTENCE_ENDING.test(line) ||
    (SENTENCE_PUNCTUATION.test(line) &&
      words >= 3 &&
      !isPrintedMenuInitialism(line, brand))
  )
    return { kind: 'prose' };
  const clean = keepPrintedMenuVariants(stripMenuPromotion(line));
  const [first, ...descriptions] = clean
    .replace(/[.!。！]+$/u, '')
    .split(DESCRIPTION_SEPARATOR);
  let name = headOfMenuName(first ?? '', BRACKETED);
  if (!name) return { kind: 'other' };
  const qualifiers = [...name.matchAll(BRACKETED)].map(([part]) =>
    part.slice(1, -1),
  );
  // Short ingredient/flavor words can help rank a catalog variant. Any
  // measured amount, nutrient judgment, or explanatory prose stays discarded.
  const hints = [...descriptions, ...qualifiers]
    .map(part => part.trim().replace(TRAILING_AMOUNT, '').trim())
    .filter(
      part =>
        part.length > 0 &&
        !NUTRIENT_COMMENT.test(part) &&
        !/^(?:열량|칼로리|나트륨|탄수화물|단백질|지방|당류)(?:\s|$)/u.test(
          part,
        ) &&
        !KOREAN_SENTENCE_ENDING.test(part),
    );
  for (let previous = ''; previous !== name;) {
    previous = name;
    name = name.replace(BRACKETED, ' ');
  }
  name = stripQuotes(
    name.replace(TRAILING_AMOUNT, '').replace(/\s+/gu, ' ').trim(),
  );
  if (!name || !HAS_LETTER.test(name) || STRUCTURE.test(name))
    return { kind: 'other' };
  if (name.length > MEAL_LIMITS.menuNameLength || name.split(' ').length > 6)
    return words > 6 ? { kind: 'prose' } : { kind: 'other' };
  const simpleHints = hints.filter(part =>
    /^[\p{L}][\p{L}\p{N} ]{0,20}$/u.test(part),
  );
  const hint =
    snackCategoryCatalogHint(name, brand, hints) ??
    (brand
      ? brandedRetailTitle(name, line, simpleHints) +
        productLabelHintSeparator +
        brand
      : simpleHints.length
        ? name + ' ' + simpleHints.join(' ')
        : undefined);
  return {
    kind: 'name',
    name,
    ...(hint && hint.length <= MEAL_LIMITS.menuNameLength
      ? { catalogHint: hint }
      : {}),
  };
}
/** Name comparison ignores spacing and letter case only. */
export function menuNameKey(name: string): string {
  return name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
}
/**
 * Reads only food names from a model reply: one name per line, 1 to 60 characters,
 * at most 8, list markers removed, repeated names merged. Calories, nutrients,
 * amounts and judgments are cut off and never kept. The reply text itself is not
 * stored or logged anywhere.
 */
export function parseMealMenuRecognitionReply(
  reply: string | null,
): MealMenuRecognitionParse {
  const text = (reply ?? '').replace(/```[a-z]*\n?/giu, '');
  const lines = (jsonLines(text) ?? text.split(/\r?\n/u))
    .map(line => line.trim())
    .filter(Boolean);
  if (!lines.length) return { status: 'not_found' };
  const names: string[] = [];
  const seen = new Map<string, string>();
  const catalogHints = new Map<string, string>();
  let prose = 0;
  for (const line of lines) {
    const read = readLine(line);
    if (read.kind === 'prose') prose += 1;
    if (read.kind !== 'name') continue;
    const key = menuNameKey(read.name);
    const earlier = seen.get(key);
    if (earlier) {
      const hint = mergeRepeatedMenuCatalogHint(
        earlier,
        catalogHints.get(earlier),
        read.name,
        read.catalogHint,
      );
      if (hint) catalogHints.set(earlier, hint);
      continue;
    }
    if (names.length === MEAL_MENU_RECOGNITION_MAX_NAMES) continue;
    seen.set(key, read.name);
    if (read.catalogHint) catalogHints.set(read.name, read.catalogHint);
    names.push(read.name);
  }
  if (names.length) return recognizedMenuNames(names, catalogHints);
  return prose === lines.length
    ? { status: 'not_found' }
    : { status: 'invalid_response' };
}
