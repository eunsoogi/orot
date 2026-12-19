import {
  ambiguousProductBrand,
  mealProductKey,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';

const original = /^(?:오리지널|오리지날|original)$/iu;
const namedFlavor = /^([\p{L}\p{N}]{1,16})(맛|향)$/u;
const literalQualifier = /^[\p{L}\p{N}]+(?:\s+[맛향])?$/u;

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
  return literalQualifier.test(normalized) && Boolean(flavorWord(normalized));
}

export function literalMealFlavorQuery(name: string, hint?: string) {
  const [title, maker] = hint?.split(productLabelHintSeparator) ?? [];
  if (!title?.startsWith(name + ' ') || maker === ambiguousProductBrand)
    return name;
  const modifier = title.slice(name.length).trim();
  return isLiteralMealFlavorQualifier(modifier) ? name + ' ' + modifier : name;
}

function flavorSpans(words: readonly string[]) {
  return words.flatMap((word, index) => {
    const complete = flavorWord(word);
    if (complete) return [{ index, width: 1, modifier: complete }];

    const suffix = words[index + 1];
    if (suffix !== '맛' && suffix !== '향') return [];
    const separated = flavorWord(word + suffix);
    return separated ? [{ index, width: 2, modifier: separated }] : [];
  });
}

function flavorComposition(
  source: { key: string; words: readonly string[] },
  target: { key: string },
) {
  // Both the complete modifier and the entire literal base must be accounted
  // for. Spaces can separate the flavor suffix, but not replace a product mark.
  const spans = flavorSpans(source.words);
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
  const wanted = shape(observed);
  const offered = shape(reference);
  if (
    wanted.key === offered.key ||
    equivalentMealFlavorComposition(wanted, offered)
  )
    return false;
  const flavors = (x: ReturnType<typeof shape>) =>
    flavorSpans(x.words).map(({ modifier }) => modifier.key);
  return JSON.stringify(flavors(wanted)) !== JSON.stringify(flavors(offered));
}
