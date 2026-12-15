// Swift token and string-value helpers for native source policies. Tokens drop comments (including
// nested block comments), keep string literal parts with their interpolations, and record lines.
export const pairs = { '(': ')', '[': ']', '{': '}' };
export const keywords = new Set([
  'for',
  'let',
  'var',
  'if',
  'guard',
  'return',
  'try',
  'switch',
  'case',
  'while',
  'do',
]);

function readString(source, start) {
  const raw = source[start] === '#';
  const quote = source.startsWith(raw ? '#"""' : '"""', start) ? '"""' : '"';
  const close = raw ? `${quote}#` : quote;
  const parts = [];
  let text = '';
  let i = start + quote.length + (raw ? 1 : 0);
  while (i < source.length && !source.startsWith(close, i)) {
    if (!raw && source.startsWith('\\(', i)) {
      let depth = 1;
      let j = i + 2;
      while (j < source.length && depth) {
        if (source[j] === '"' || source.startsWith('#"', j)) j = readString(source, j).end;
        else ((depth += { '(': 1, ')': -1 }[source[j]] ?? 0), (j += 1));
      }
      parts.push(text, { expr: tokenize(source.slice(i + 2, j - 1)) });
      ((text = ''), (i = j));
    } else if (!raw && source[i] === '\\') {
      text += { n: '\n', t: '\t', 0: '\0' }[source[i + 1]] ?? source[i + 1];
      i += 2;
    } else text += source[i++];
  }
  parts.push(text);
  return { parts, end: Math.min(source.length, i + close.length) };
}

/** Swift tokens without comments; each token keeps its line and whether a line break precedes it. */
export function tokenize(source) {
  const tokens = [];
  let line = 1;
  let nl = true;
  for (let i = 0; i < source.length;) {
    const rest = source.slice(i);
    const word = /^(?:[A-Za-z_]\w*|\$\d+|\d[\w.]*)/.exec(rest)?.[0];
    let end = i + 1;
    if (source.startsWith('//', i))
      end = source.includes('\n', i) ? source.indexOf('\n', i) : source.length;
    else if (source.startsWith('/*', i)) {
      let depth = 0;
      for (end = i; end < source.length; end += 1) {
        if (source.startsWith('/*', end)) ((depth += 1), (end += 1));
        else if (source.startsWith('*/', end) && (end += 1) && !(depth -= 1)) break;
      }
      end += 1;
    } else if (source[i] === '"' || source.startsWith('#"', i)) {
      const string = readString(source, i);
      tokens.push({ type: 'string', parts: string.parts, value: '"', line, nl });
      end = string.end;
      nl = false;
    } else if (word)
      (tokens.push({ type: 'word', value: word, line, nl }), (end = i + word.length), (nl = false));
    else if (!/\s/.test(source[i]))
      (tokens.push({ type: 'punct', value: source[i], line, nl }), (nl = false));
    for (const char of source.slice(i, end)) if (char === '\n') ((line += 1), (nl = true));
    i = end;
  }
  return tokens;
}

export const closing = (tokens, open) => {
  const stack = [];
  for (let i = open; i < tokens.length; i += 1) {
    if (tokens[i].type !== 'punct') continue;
    if (pairs[tokens[i].value]) stack.push(pairs[tokens[i].value]);
    else if (tokens[i].value === stack.at(-1) && (stack.pop(), !stack.length)) return i;
  }
  return tokens.length - 1;
};
/** Split `tokens[from..to)` on top-level commas. */
export function split(tokens, from, to) {
  const items = [];
  for (let i = from, start = from; i <= to; i += 1) {
    if (i === to || (tokens[i].value === ',' && tokens[i].type === 'punct')) {
      if (i > start) items.push([start, i]);
      start = i + 1;
    } else if (pairs[tokens[i].value] && tokens[i].type === 'punct') i = closing(tokens, i);
  }
  return items;
}
export const product = (sets) =>
  sets.reduce(
    (all, set) => (all && set ? all.flatMap((a) => set.map((b) => a + b)).slice(0, 64) : null),
    [''],
  );

/** Evaluate one complete join at its first operand. A suffix alone can look like a tab id. */
export function joinedStrings(tokens, start, lookup) {
  const token = tokens[start];
  if (tokens[start - 1]?.value === '+') return null;
  const grouped = token.value === '(' && tokens[start - 1]?.type !== 'word';
  if (
    !grouped &&
    token.type !== 'string' &&
    !(token.type === 'word' && lookup(token.value)?.strings)
  )
    return null;
  let end = grouped ? closing(tokens, start) + 1 : start + 1;
  if (grouped && tokens[end]?.value !== '+') return null;
  while (tokens[end]?.value === '+' && tokens[end + 1])
    end = tokens[end + 1].value === '(' ? closing(tokens, end + 1) + 1 : end + 2;
  return evaluate(tokens, start, end, lookup);
}

/** Possible string values of `tokens[from..to)`, or null when not a resolvable string expression. */
export function evaluate(tokens, from, to, lookup) {
  const operands = [];
  for (let i = from; i < to; i += 2) {
    const token = tokens[i];
    if (token.type === 'string')
      operands.push(
        product(
          token.parts.map((p) =>
            typeof p === 'string' ? [p] : evaluate(p.expr, 0, p.expr.length, lookup),
          ),
        ),
      );
    else if (token.type === 'word') operands.push(lookup(token.value)?.strings ?? null);
    else if (token.value === '(') {
      const end = closing(tokens, i);
      if (end >= to || tokens[end].value !== ')') return null;
      operands.push(evaluate(tokens, i + 1, end, lookup));
      i = end;
    } else return null;
    if (i + 1 < to && (tokens[i + 1].value !== '+' || i + 2 === to)) return null;
  }
  return operands.length ? product(operands) : null;
}
/** A continued string join can put the operator on either side of a line break. */
export function declarationValue(tokens, start, lookup) {
  let equals = start + 2;
  while (
    equals < tokens.length &&
    !tokens[equals].nl &&
    !['=', '{', ';', '}'].includes(tokens[equals].value)
  )
    equals += 1;
  if (tokens[equals]?.value !== '=') return null;
  let end = equals + 1;
  while (end < tokens.length) {
    const { value, nl } = tokens[end];
    if (value === ';' || value === '}') break;
    if (end > equals + 1 && nl && tokens[end - 1].value !== '+' && value !== '+') break;
    end = pairs[value] ? closing(tokens, end) + 1 : end + 1;
  }
  return {
    strings: evaluate(tokens, equals + 1, end, lookup),
    elements: elements(tokens, equals + 1, end, lookup),
  };
}

/** Possible element values of an array literal or bound collection, as tuples of string sets. */
export function elements(tokens, from, to, lookup) {
  if (to - from === 1 && tokens[from].type === 'word')
    return lookup(tokens[from].value)?.elements ?? null;
  if (tokens[from]?.value !== '[' || closing(tokens, from) !== to - 1) return null;
  return split(tokens, from + 1, to - 1).map(([a, b]) =>
    tokens[a].value === '(' && closing(tokens, a) === b - 1
      ? split(tokens, a + 1, b - 1).map(([c, d]) => evaluate(tokens, c, d, lookup))
      : [evaluate(tokens, a, b, lookup)],
  );
}
export const has = (set, value) => Boolean(set?.includes(value));
export const args = (tokens, open) =>
  split(tokens, open + 1, closing(tokens, open)).map(([a, b]) =>
    tokens[a + 1]?.value === ':' && tokens[a].type === 'word'
      ? { label: tokens[a].value, from: a + 2, to: b }
      : { label: null, from: a, to: b },
  );
