// Existing catalog lexical spelling, distinct from brands, variants and
// loose search-family hints. Share it with the established score normalizers.
const replacement = ['오징어젓갈', '오징어젓'] as const;

export const mealLexicalSpelling = {
  replacement,
  hint: (folded: string) =>
    folded.includes(replacement[0]) ? replacement[1] : undefined,
};

/** One whole written word may change spelling. Every surrounding qualifier
 * stays present; marked, compact, bracketed and repeated ambiguous inputs
 * keep the ordinary All discovery path. */
export function wholeMealLexicalAlias(title: string) {
  const literal = title.normalize('NFKC').trim();
  if (!/^\p{L}+(?:\s+\p{L}+)*$/u.test(literal)) return;
  const words = literal.split(/\s+/u);
  const [original, alias] = replacement;
  const at = words.indexOf(original);
  if (at < 0 || words.lastIndexOf(original) !== at) return;
  words[at] = alias;
  return words.join(' ');
}
