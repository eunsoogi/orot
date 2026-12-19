import { foodSearchName } from '../nutritionReference/foodSearchName';

// Parenthesized flavor words can be part of the official printed name.
export const printedLabelWords = (line: string) =>
  line.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];

/** A comma between adjacent digits belongs to the printed label or measure. */
export const menuDescriptionComma = String.raw`(?:(?<!\p{Nd})[,，]|[,，](?!\p{Nd}))`;

const packageAmount = /\s*\d+(?:[.,]\d+)?\s*(?:ml|kg|g|l|밀리리터|그램)\s*$/iu;

/** Interpret only a complete trailing package measure or a group containing
 * nothing else. A bracketed flavor/variant is still part of the title. */
export function printedPackageMeasure(line: string) {
  const normalized = line.normalize('NFKC');
  const group = /\s*\(([^()]*)\)\s*$/u.exec(normalized);
  const measured = packageAmount.exec(group ? group[1]! : normalized);
  if (!measured || (group && measured[0].trim() !== group[1]!.trim()))
    return undefined;
  return {
    title: normalized.slice(0, group?.index ?? measured.index),
    amount: measured[0].replace(/\s+/gu, '').toLowerCase(),
  };
}
/** Normalize literal package metadata only to compare labels. No amount or
 * nutrient in the selected food snapshot is filled from these measurements. */
export function retailPackageQuantity(amount: string) {
  const match = /^(\d+)(?:\.(\d+))?(ml|kg|g|l|밀리리터|그램)$/u.exec(amount);
  if (!match) return;
  const [, whole = '', fraction = '', unit] = match;
  // Preserve the accepted numeric domain, but never use a binary float for
  // equality or to apply the metric unit shift.
  const finite = Number(fraction ? whole + '.' + fraction : whole);
  if (!Number.isFinite(finite) || finite <= 0) return;
  const digits = (whole + fraction).replace(/^0+/u, '');
  const coefficient = digits.replace(/0+$/u, '');
  const unitShift = unit === 'kg' || unit === 'l' ? 3 : 0;
  const exponent =
    unitShift - fraction.length + digits.length - coefficient.length;
  return {
    value: coefficient + 'e' + exponent,
    volume: unit === 'ml' || unit === 'l' || unit === '밀리리터',
  };
}

/** Comparable within an axis. A nonzero integral part followed by a
 * three-digit comma group may be thousands punctuation, not a decimal. */
export function printedPackageQuantityKey(amount: string) {
  if (/^0*[1-9]\d*,\d{3}\D/u.test(amount)) return;
  const quantity = retailPackageQuantity(amount.replace(',', '.'));
  if (quantity) return (quantity.volume ? 'volume:' : 'mass:') + quantity.value;
}

export const withoutPrintedPackageWeight = (line: string) =>
  printedPackageMeasure(line)?.title ?? line.normalize('NFKC');

// Grammatical postfixes, not a vocabulary of flavors. Keep these words in
// the full official identity; ignore them only for form or index candidates.
const flavorPostfix =
  /(?:\s*\([^()]*[맛향]\s*\)|\s+[\p{L}\p{N}]+\s*[맛향])\s*$/u;
export const printedTitleHead = (label: string) =>
  withoutPrintedPackageWeight(label).replace(flavorPostfix, '').trimEnd();

const packageCount =
  /\s*(?:×\s*\d+|\d+\s*(?:개입|개|팩입|팩|입|봉|캔|병|포|세트|인분))\s*$/iu;
// A bare X318 can be a series code, regardless of case. Latin x is
// multiplication when separated from the count, wrapped by itself, or
// immediately after a verified physical package measure.
const asciiMultiplier = /(?:^|\s)[xｘ](\s*)\p{Nd}+\s*$/iu;
const wrappedMultiplier = /^x\s*\d+$/iu;
const wrappedCount = /\s*(?:\(([^()]*)\)|\[([^[\]]*)\])\s*$/u;

/** Strip a known whole multiplier before generic amount handling can keep
 * an orphaned X. Preserve the literal spelling of the remaining food title. */
export function withoutExplicitPackageMultiplier(title: string): string {
  const symbolic = /\s*×\s*\p{Nd}+\s*$/u.exec(title);
  if (symbolic && symbolic.index > 0)
    return title.slice(0, symbolic.index).trimEnd();
  const multiplier = asciiMultiplier.exec(title);
  if (!multiplier) return title;
  const base = title.slice(0, multiplier.index).trimEnd();
  return base && (multiplier[1] || printedPackageMeasure(base)) ? base : title;
}

/** A spaced single-letter series and a decimal code are the same literal
 * identity as the attached spelling, not an unqualified consumed amount. */
export const hasSpacedRetailDecimalSeries = (title: string) =>
  /(?:^|\s)[a-zａ-ｚ]\s+\p{Nd}+[.,．，]\p{Nd}+\s*$/iu.test(title);

function withoutPackageCount(title: string): string {
  const group = wrappedCount.exec(title);
  if (group) {
    const content = (group[1] ?? group[2] ?? '').trim();
    return content &&
      (!content.replace(packageCount, '') || wrappedMultiplier.test(content))
      ? title.slice(0, group.index)
      : title;
  }
  const withoutMultiplier = withoutExplicitPackageMultiplier(title);
  if (withoutMultiplier !== title) return withoutMultiplier;
  const without = title.replace(packageCount, '');
  return without === title ? title : without.replace(/\s+[x×]\s*$/iu, '');
}

/** Serving and multipack syntax is not a product name; keep literal flavor
 * and other title qualifiers when comparing whole products. */
export function withoutRetailPackageSyntax(title: string, retainTitle = false) {
  let head = title.trimEnd();
  for (let previous = ''; previous !== head;) {
    previous = head;
    head = withoutPackageCount(
      retainTitle ? withoutPrintedPackageWeight(head) : printedTitleHead(head),
    ).trimEnd();
  }
  return head;
}

// Framing words belong to an explanation or a list of alternatives, never to
// an inferred maker. Check this before the dotted-product exception.
export const startsMenuProse = (line: string) =>
  /^(?:또는|혹은|아니면|예시(?:로|는)?|예컨대|가령|예를\s+들어|사진(?:에서|에는|\s+속)|or|example|for\s+example)(?=$|[\s,:：])/iu.test(
    line.normalize('NFKC'),
  );

const bareSerialInitials =
  /^\p{L}+(?:['’]\p{L}+)*\d+\s+(?:[a-z]\s*\.\s*){2,6}$/iu;
const oneMakerWord = /^(\p{L}{2,20})\s+/u;

/** A supplied brand is a syntactic claim, never proof of the maker. It may
 * account for more than one title word only when the prefix actually agrees. */
function afterClaimedBrand(title: string, claim: string): string | undefined {
  const maker = foodSearchName(claim);
  if (maker.length < 2) return;
  let prefix = '';
  for (const word of title.matchAll(/\S+/gu)) {
    prefix += foodSearchName(word[0]);
    if (!maker.startsWith(prefix)) return;
    if (prefix === maker)
      return title.slice(word.index! + word[0].length).trimStart();
  }
}

export function isPrintedMenuInitialism(
  line: string,
  claimedBrand?: string,
): boolean {
  const title = line.normalize('NFKC');
  if (startsMenuProse(title)) return false;
  if (bareSerialInitials.test(title)) return true;
  if (claimedBrand)
    return bareSerialInitials.test(
      afterClaimedBrand(title, claimedBrand) ?? '',
    );
  const prefix = oneMakerWord.exec(title);
  return (
    !!prefix &&
    !/(?:에서|에는|께서|에게|으로|라고|부터|까지)$/u.test(prefix[1] ?? '') &&
    bareSerialInitials.test(title.slice(prefix[0].length))
  );
}

/** One normalized typography for both the literal-title key and sign veto. */
export const canonicalRetailTypography = (value: string) =>
  value.normalize('NFKC').replace(/[‐‑−]/gu, '-');

const jelly =
  /(?:젤리|jelly|gummies|gummy)(?:[\p{L}\p{N}]{0,10}(?:맛|향|flavou?r))?$/iu;
const drink = /(?:음료|드링크|beverage|drink)$/iu;

function declaredRetailForm(value: string | undefined) {
  const word = value?.trim();
  if (word && /^(?:음료|드링크|beverage|drink)$/iu.test(word)) return 'drink';
  if (word && /^(?:젤리|jelly|gummies|gummy)$/iu.test(word)) return 'jelly';
}

export const isDeclaredRetailJelly = (value: string) =>
  declaredRetailForm(value) === 'jelly';

const closingPair = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
]);
const closing = new Set(closingPair.values());
/** Descriptor contents may be a whole official title, but only a single
 * balanced wrapper is eligible when there is no outside product text. */
export function retailTitleParts(title: string) {
  const expected: string[] = [];
  const wrapped: string[] = [];
  let main = '';
  let start = 0;
  let balanced = true;
  let terminalQualifier: string | undefined;
  for (const [offset, char] of title.split('').entries()) {
    const next = closingPair.get(char);
    if (next) {
      if (!expected.length) {
        main += ' ';
        start = offset + 1;
        balanced = true;
      }
      expected.push(next);
    } else if (closing.has(char)) {
      if (expected.length) {
        if (expected.pop() !== char) balanced = false;
        if (!expected.length && balanced) {
          const qualifier = title.slice(start, offset);
          wrapped.push(qualifier);
          if (offset + 1 === title.length) terminalQualifier = qualifier;
        }
      }
      if (!expected.length) main += ' ';
    } else if (!expected.length) {
      main += char;
    }
  }
  return { main, wrapped, terminalQualifier };
}

/** Parenthetical display qualifiers cannot hide the outside food form. A
 * wrapper is the literal title only when there is no outside product text. */
export function literalRetailForm(title: string) {
  let source = title.normalize('NFKC');
  for (;;) {
    const { main, wrapped, terminalQualifier } = retailTitleParts(
      withoutRetailPackageSyntax(source),
    );
    const key = printedLabelWords(withoutRetailPackageSyntax(main))
      .join('')
      .toLowerCase();
    if (key) {
      if (drink.test(key)) return 'drink';
      if (jelly.test(key)) return 'jelly';
      return declaredRetailForm(terminalQualifier);
    }
    const wrappedTitle = wrapped[0];
    if (
      wrapped.length !== 1 ||
      !wrappedTitle ||
      wrappedTitle.length >= source.length
    )
      return;
    source = wrappedTitle;
  }
}
