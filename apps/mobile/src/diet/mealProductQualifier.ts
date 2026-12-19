import {
  ambiguousProductBrand,
  mealProductKey,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import { retailProductMarks } from './mealFoodProductTermEvidence';
import { canonicalRetailTypography } from './mealMenuRetailIdentity';

const original = /^(?:오리지널|오리지날|original)$/iu;
const namedFlavor = /^([\p{L}\p{N}]{1,16})(맛|향)$/u;
const literalQualifier = /^[\p{L}\p{N}]+(?:\s+[맛향])?$/u;
const simpleCatalogQualifier = /^[\p{L}][\p{L}\p{N} ]{0,20}$/u;
const markedQualifier = /^[\p{L}\p{N}]+(?:[+-][\p{L}\p{N}]+)+$/u;

/** Validate the whole written modifier without treating a mark as optional.
 * Folding is only a shape check; comparison keeps the literal marked key. */
export function markedMealFlavorKey(value: string) {
  const literal = canonicalRetailTypography(value).trim().toLowerCase();
  if (literal.length > 21 || !markedQualifier.test(literal)) return;
  return namedFlavor.test(literal.replace(/[+-]/gu, '')) ? literal : undefined;
}

export const isCatalogQualifierText = (value: string) =>
  simpleCatalogQualifier.test(value) || Boolean(markedMealFlavorKey(value));

export const catalogQualifierProductKey = (value: string) =>
  markedMealFlavorKey(value) ?? mealProductKey(value);

/** A single literal modifier is evidence, not a synthesized flavor or portion. */
function flavorWord(word: string) {
  const key = mealProductKey(word);
  if (original.test(key))
    return { key, aliases: ['오리지널', '오리지날', 'original'] };
  const flavor = namedFlavor.exec(key);
  if (!flavor) return;
  const [, stem, ending] = flavor;
  return {
    key,
    aliases:
      ending === '맛' && /(?:운|은|한)$/u.test(stem!) ? [key, stem!] : [key],
  };
}

export function isLiteralMealFlavorQualifier(value: string) {
  const normalized = value.normalize('NFKC').trim();
  return Boolean(
    markedMealFlavorKey(normalized) ??
    (literalQualifier.test(normalized) && flavorWord(normalized)),
  );
}

/** A bracket is not authority to choose one of two different product marks. */
export function catalogQualifierHints(parts: readonly string[]) {
  const hints = parts.filter(isCatalogQualifierText);
  const flavors = hints.filter(isLiteralMealFlavorQualifier);
  return flavors.some(markedMealFlavorKey) &&
    new Set(flavors.map(catalogQualifierProductKey)).size > 1
    ? hints.filter(part => !isLiteralMealFlavorQualifier(part))
    : hints;
}

export function literalMealFlavorQuery(name: string, hint?: string) {
  const [title, maker] = hint?.split(productLabelHintSeparator) ?? [];
  if (!title?.startsWith(name + ' ') || maker === ambiguousProductBrand)
    return name;
  const modifier = title.slice(name.length).trim();
  return isLiteralMealFlavorQualifier(modifier) ? name + ' ' + modifier : name;
}

function flavorSpans<Flavor>(
  words: readonly string[],
  interpret: (word: string) => Flavor | undefined,
) {
  return words.flatMap((word, index) => {
    const complete = interpret(word);
    if (complete) return [{ index, width: 1, modifier: complete }];

    const suffix = words[index + 1];
    if (suffix !== '맛' && suffix !== '향') return [];
    const separated = interpret(word + suffix);
    return separated ? [{ index, width: 2, modifier: separated }] : [];
  });
}

/** Separate a literal flavor descriptor from its explicitly written outer
 * food. The caller must corroborate the form, not guess from the modifier. */
function mealFlavorOuterTitle(title: string) {
  const literal = title.normalize('NFKC');
  const terms = [...literal.matchAll(/[\p{L}\p{N}]+/gu)];
  const spans = flavorSpans(
    terms.map(term => term[0]),
    word => (namedFlavor.test(word) ? word : undefined),
  );
  if (spans.length !== 1) return;
  const { index, width } = spans[0]!;
  const last = terms[index + width - 1]!;
  // Keep balanced descriptors and punctuation for the stock form parser.
  return literal.slice(last.index + last[0].length).trimStart() || undefined;
}

/** Attribute the outer food only if its exact span keeps every product
 * mark and independently declares the same form as the whole title. */
export function primaryMealFlavorTitle<
  Title extends { title: string; key: string; form?: string },
>(title: Title, describe: (literal: string) => Title): Title {
  if (!title.form) return title;
  const outer = mealFlavorOuterTitle(title.title);
  const primary = outer ? describe(outer) : undefined;
  if (!primary || primary.form !== title.form) return title;
  const marks = (key: string) => key.match(retailProductMarks)?.join('');
  return marks(primary.key) === marks(title.key) ? primary : title;
}

function flavorComposition(
  source: { key: string; words: readonly string[] },
  target: { key: string },
) {
  // Both the complete modifier and the entire literal base must be accounted
  // for. Spaces can separate the flavor suffix, but not replace a product mark.
  const spans = flavorSpans(source.words, flavorWord);
  if (spans.length !== 1) return false;
  const { index, width, modifier } = spans[0]!;
  const base = [
    ...source.words.slice(0, index),
    ...source.words.slice(index + width),
  ].join('');
  return (
    base.length >= 2 &&
    (source.key === base + modifier.key ||
      source.key === modifier.key + base) &&
    modifier.aliases.some(
      alias => target.key === base + alias || target.key === alias + base,
    )
  );
}

export function equivalentMealFlavorComposition(
  left: { key: string; words: readonly string[] },
  right: { key: string; words: readonly string[] },
) {
  return flavorComposition(left, right) || flavorComposition(right, left);
}

/** A fallback reference can't claim a flavor the observed product did not
 * name. Complete compositional spellings still identify the same flavor. */
export function disagreesWithObservedMealFlavor(
  observed: string,
  reference: string,
) {
  const shape = (text: string) => ({
    key: mealProductKey(text),
    words: text.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [],
  });
  const marked = (value: string) =>
    (value.normalize('NFKC').match(/[\p{L}\p{N}+\-‐‑−]+/gu) ?? [])
      .map(markedMealFlavorKey)
      .filter(Boolean);
  if (JSON.stringify(marked(observed)) !== JSON.stringify(marked(reference)))
    return true;
  const wanted = shape(observed);
  const offered = shape(reference);
  if (
    wanted.key === offered.key ||
    equivalentMealFlavorComposition(wanted, offered)
  )
    return false;
  const flavors = (x: ReturnType<typeof shape>) =>
    flavorSpans(x.words, flavorWord).map(({ modifier }) => modifier.key);
  return JSON.stringify(flavors(wanted)) !== JSON.stringify(flavors(offered));
}
