import { distance } from './mealMenuCatalogSimilarity';

type ProductWords = {
  readonly key: string;
  readonly words: readonly string[];
  readonly form?: string;
  readonly variant: string;
};

/** The verified producer registry already identified a maker and complete
 * product. Recover that one literal alias token without cutting off text. */
export function declaredManufacturerAlias(
  words: readonly string[],
  product: string,
) {
  return words.find(
    (_word, index) =>
      words.filter((_candidate, i) => index !== i).join('') === product,
  );
}

/** Corroborate every explicitly requested product word with separate literal
 * catalog words. A short typo is supported only by one unambiguous whole word;
 * serials, signs, different product forms and variants cannot be synthesized. */
export function completeNamedProductWords(
  wanted: ProductWords,
  offered: ProductWords,
) {
  if (
    wanted.words.length < 2 ||
    wanted.words.some(word => word.length < 2) ||
    wanted.key !== wanted.words.join('') ||
    offered.key !== offered.words.join('') ||
    wanted.variant !== offered.variant ||
    (wanted.form && wanted.form !== offered.form)
  )
    return;

  const remaining = [...offered.words];
  const aligned = [...wanted.words];
  const missing: number[] = [];
  for (const [index, word] of wanted.words.entries()) {
    const exact = remaining.indexOf(word);
    if (exact === -1) missing.push(index);
    else remaining.splice(exact, 1);
  }
  if (missing.length > 1) return;
  if (missing.length === 1) {
    const index = missing[0]!;
    const word = wanted.words[index]!;
    const letters = /^\p{L}{3,}$/u;
    if (!letters.test(word)) return;
    const repairs = [
      ...new Set(
        remaining.filter(
          next => letters.test(next) && distance(word, next) === 1,
        ),
      ),
    ];
    if (repairs.length !== 1) return;
    aligned[index] = repairs[0]!;
  }
  return aligned.join('');
}
