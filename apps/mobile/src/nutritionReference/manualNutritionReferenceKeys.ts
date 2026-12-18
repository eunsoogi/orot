import { foodSearchName } from './foodSearchName';
import { nutritionReferenceIndexGrams } from './nutritionReferenceQuery';

const MAX_GRAMS = 6;
const MAX_PREFIXES = 3;

export const manualSearchTerms = (text: string): string[] =>
  text.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];

/** A short Korean misspelling may share no complete trigram. Generate one
 * component change and exact-seek those names in an existing name B-tree. */
export function shortHangulEdits(key: string): string[] {
  if (!/^[가-힣]{2,6}$/u.test(key)) return [];
  const alternatives: string[] = [];
  for (const [position, character] of [...key].entries()) {
    const code = character.codePointAt(0)! - 0xac00;
    for (const [step, count] of [
      [588, 19],
      [28, 21],
      [1, 28],
    ] as const) {
      const original = Math.floor(code / step) % count;
      for (let part = 0; part < count; part++) {
        if (part === original) continue;
        const spelling = String.fromCodePoint(
          0xac00 + code + (part - original) * step,
        );
        alternatives.push(
          key.slice(0, position) + spelling + key.slice(position + 1),
        );
      }
    }
  }
  return alternatives;
}

/** Direct seeks for small reordered queries protect exact whole names from
 * common substring postings. At most 4! keys, deduplicated before binding. */
function exactPermutations(terms: string[]): string[] {
  if (terms.length < 2 || terms.length > 4) return [];
  const ordered = (rest: string[]): string[] =>
    rest.length === 0
      ? ['']
      : rest.flatMap((term, i) =>
          ordered(rest.filter((_, j) => i !== j)).map(tail => term + tail),
        );
  return [...new Set(ordered(terms))];
}

export function manualNameKeys(
  terms: string[],
  product: string,
  hints: readonly string[],
  key: string,
  size: number,
) {
  const anchors = [
    ...new Set([product, ...hints, ...terms, key].map(foodSearchName)),
  ];
  const sets = anchors.map(anchor =>
    nutritionReferenceIndexGrams(anchor, size),
  );
  return {
    grams: [
      ...new Set(sets.flatMap(row => row.slice(0, 1)).concat(sets.flat())),
    ].slice(0, MAX_GRAMS),
    prefixes: [
      ...new Set(
        [...terms, product, key].map(word =>
          [...foodSearchName(word)].slice(0, 2).join(''),
        ),
      ),
    ]
      .filter(prefix => [...prefix].length === 2)
      .slice(0, MAX_PREFIXES),
    exact: exactPermutations(terms.map(foodSearchName).filter(Boolean)),
  };
}
