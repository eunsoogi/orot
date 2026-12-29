/** Shared slash context for the dependency-free runtime import tokenizer. */

const REGEX_PREFIXES = new Set([
  ...'! != !== && ( , : ; = == === => ? ?? [ { | ||'.split(' '),
  ...'+ - * / % ** ^ & ~ <= >= << ...'.split(' '),
  ...'+= -= *= /= %= **= ^= &= |= <<= >>= >>>= &&= ||= ??='.split(' '),
]);

// Match the complete operator before deciding whether the following slash can start an operand.
export const MULTI_PUNCTUATORS = [...REGEX_PREFIXES, '++', '--', '?.', '>>', '>>>']
  .filter((punctuation) => punctuation.length > 1)
  .sort((left, right) => right.length - left.length);

const REGEX_KEYWORDS = new Set(
  'await case return throw yield typeof void delete instanceof in new else do'.split(' '),
);

const CONTROL_HEADS = new Set(['if', 'while', 'for', 'with', 'switch', 'catch']);

function keywordAt(tokens, index, keywords) {
  const token = tokens[index];
  return (
    token?.type === 'identifier' &&
    keywords.has(token.value) &&
    !['.', '?.'].includes(tokens[index - 1]?.value)
  );
}

function closesControlHead(tokens, end = tokens.length - 1) {
  let depth = 0;
  for (let index = end; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.type !== 'punctuation') continue;
    if (token.value === ')') depth += 1;
    else if (token.value === '(' && --depth === 0) {
      return (
        keywordAt(tokens, index - 1, CONTROL_HEADS) ||
        (tokens[index - 1]?.value === 'await' && tokens[index - 2]?.value === 'for')
      );
    }
  }
  return false;
}

// Some words can be either a TypeScript/JavaScript operand or an
// expression-introducing keyword. This scanner cannot prove that distinction
// without the enclosing grammar, so a slash after their bang fails closed.
const CONTEXTUAL_BANG_WORDS = new Set(['await', 'yield', 'of', 'as', 'satisfies']);
const BANG_PREFIX_WORDS = new Set([...REGEX_KEYWORDS, 'default']);

/** A bang can be logical-not before an operand or a no-line-break TypeScript
 * non-null assertion after one. Repeated bangs retain the context of the first.
 * Do not guess whether a closing brace/angle, contextual word or unsupported
 * token ended an expression; an ambiguous slash must retain required checks. */
function bangContext(tokens) {
  let index = tokens.length - 1;
  while (tokens[index]?.type === 'punctuation' && tokens[index].value === '!') {
    if (tokens[index].lineBreakBefore) return 'regex';
    index -= 1;
  }
  const previous = tokens[index];
  if (!previous) return 'regex';
  if (previous.type === 'punctuation') {
    if (previous.value === ')') return closesControlHead(tokens, index) ? 'regex' : 'postfix';
    if (previous.value === ']' || /^\d$/.test(previous.value)) return 'postfix';
    return REGEX_PREFIXES.has(previous.value) ? 'regex' : 'ambiguous';
  }
  if (previous.type === 'identifier') {
    if (keywordAt(tokens, index, CONTEXTUAL_BANG_WORDS)) return 'ambiguous';
    if (keywordAt(tokens, index, BANG_PREFIX_WORDS)) return 'regex';
    return 'postfix';
  }
  return ['string', 'template', 'regex'].includes(previous.type) ? 'postfix' : 'ambiguous';
}

/** Preserve the existing regex contexts for every other operator. */
export function slashContext(tokens) {
  const previous = tokens.at(-1);
  if (!previous) return 'regex';
  const direction = (operand) => (operand ? 'regex' : 'division');
  if (previous.type === 'punctuation') {
    if (previous.value === '!') return bangContext(tokens);
    if (previous.value === ')') return direction(closesControlHead(tokens));
    return direction(REGEX_PREFIXES.has(previous.value));
  }
  return direction(keywordAt(tokens, tokens.length - 1, REGEX_KEYWORDS));
}
