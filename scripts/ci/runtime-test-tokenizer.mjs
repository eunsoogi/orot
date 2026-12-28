/** Tokenize source without executing it while preserving template loader expressions. */

import { MULTI_PUNCTUATORS, slashContext } from './runtime-test-regex-context.mjs';

// Complete ECMAScript identifier code points are necessary to tell an
// operand name from the prefix-operator context of a following bang.
const IDENTIFIER_START = /^[$_\p{ID_Start}]$/u;
const IDENTIFIER_PART = /^[$\u200c\u200d\p{ID_Continue}]$/u;
const LINE_TERMINATOR = /[\r\n\u2028\u2029]/u;

const JSX_NAME_PART = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}-]*/u;
const JSX_TRIVIA = /^(?:\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*)*/;

function readJsxName(source, start) {
  const skipTrivia = (index) => index + JSX_TRIVIA.exec(source.slice(index))[0].length;
  let cursor = skipTrivia(start);
  if (source[cursor] === '>') return { name: '', cursor };
  let name = '';
  for (;;) {
    const part = JSX_NAME_PART.exec(source.slice(cursor));
    if (!part) return null;
    name += part[0];
    cursor = skipTrivia(cursor + part[0].length);
    const separator = source[cursor];
    if (separator !== '.' && separator !== ':') return { name, cursor };
    name += separator;
    cursor = skipTrivia(cursor + 1);
  }
}

function closingJsxNames(source, start) {
  const names = new Set();
  for (
    let index = source.indexOf('</', start);
    index >= 0;
    index = source.indexOf('</', index + 2)
  ) {
    const closing = readJsxName(source, index + 2);
    if (closing && source[closing.cursor] === '>') names.add(closing.name);
  }
  return names;
}

// A slash in JSX child text can look like an operator-led regex while crossing a real
// JavaScript expression. Without parsing JSX, that boundary is not proven safe to skip.
function mayCrossJsxExpression(tokens, source, start, end) {
  if (!source.slice(start, end).includes('{') || source.indexOf('</', start) < 0) return false;
  const closingNames = closingJsxNames(source, start);
  if (!closingNames.size) return false;
  let depth = 0;
  let tagEnd = false;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.type !== 'punctuation') continue;
    if (token.value === '}') depth += 1;
    else if (token.value === '{') {
      if (!depth) return false;
      depth -= 1;
    }
    if (depth) continue;
    if (token.value.startsWith('>')) tagEnd = true;
    if (tagEnd && token.value === '<') {
      const opening = readJsxName(source, token.start + 1);
      if (opening && closingNames.has(opening.name)) return true;
    }
  }
  return false;
}

export function scanRegion(source, start = 0, stopAtBrace = false) {
  const tokens = [];
  // Loader inventory includes nested template expressions. Slash context
  // follows only complete outer lexical tokens, so a template stays an operand.
  const lexicalTokens = [];
  let index = start;
  let braceDepth = 0;
  let lineBreakBefore = false;

  const add = (type, value, tokenStart) => {
    const token = { type, value, start: tokenStart, lineBreakBefore };
    tokens.push(token);
    lexicalTokens.push(token);
    lineBreakBefore = false;
  };

  while (index < source.length) {
    const character = source[index];
    if (/\s/.test(character)) {
      if (LINE_TERMINATOR.test(character)) lineBreakBefore = true;
      index += 1;
      continue;
    }
    if (source.startsWith('//', index)) {
      const end = source.slice(index + 2).search(LINE_TERMINATOR);
      if (end < 0) return { tokens, index: source.length };
      index += end + 3;
      lineBreakBefore = true;
      continue;
    }
    if (source.startsWith('/*', index)) {
      const end = source.indexOf('*/', index + 2);
      if (end < 0) throw new Error('unclosed block comment');
      if (LINE_TERMINATOR.test(source.slice(index, end))) lineBreakBefore = true;
      index = end + 2;
      continue;
    }
    if (stopAtBrace && character === '}' && braceDepth === 0) {
      return { tokens, index: index + 1 };
    }
    if (character === '"' || character === "'") {
      const tokenStart = index;
      const quote = character;
      index += 1;
      let value = '';
      let escaped = false;
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\') {
          escaped = true;
          index += 1;
          if (index >= source.length) break;
        }
        if (source[index] === '\n' || source[index] === '\r')
          throw new Error('unclosed string literal');
        value += source[index++];
      }
      if (source[index] !== quote) throw new Error('unclosed string literal');
      index += 1;
      add('string', escaped ? null : value, tokenStart);
      continue;
    }
    if (character === '`') {
      const tokenStart = index;
      index += 1;
      let value = '';
      let escaped = false;
      let interpolated = false;
      const embeddedTokens = [];
      while (index < source.length) {
        if (source[index] === '\\') {
          escaped = true;
          index += 2;
          continue;
        }
        if (source[index] === '`') break;
        if (source.startsWith('${', index)) {
          interpolated = true;
          const expression = scanRegion(source, index + 2, true);
          embeddedTokens.push(...expression.tokens);
          index = expression.index;
          continue;
        }
        value += source[index++];
      }
      if (source[index] !== '`') throw new Error('unclosed template literal');
      index += 1;
      add('template', !escaped && !interpolated ? value : null, tokenStart);
      tokens.push(...embeddedTokens);
      continue;
    }
    const slash = character === '/' ? slashContext(lexicalTokens) : null;
    if (slash === 'ambiguous')
      throw new Error('ambiguous slash after non-null assertion or logical not');
    // A raw JSX child may look like a postfix assertion, even though its slash
    // is text. Keep the existing fail-closed JSX expression boundary here too.
    if (slash === 'postfix' && mayCrossJsxExpression(lexicalTokens, source, index, source.length))
      throw new Error('ambiguous slash crossing JSX expression');
    if (slash === 'regex') {
      const tokenStart = index++;
      let characterClass = false;
      let escaped = false;
      let closed = false;
      while (index < source.length) {
        const current = source[index++];
        if (LINE_TERMINATOR.test(current)) throw new Error('unclosed regular expression');
        if (escaped) escaped = false;
        else if (current === '\\') escaped = true;
        else if (current === '[') characterClass = true;
        else if (current === ']') characterClass = false;
        else if (current === '/' && !characterClass) {
          closed = true;
          break;
        }
      }
      if (!closed) throw new Error('unclosed regular expression');
      if (mayCrossJsxExpression(tokens, source, tokenStart, index))
        throw new Error('ambiguous regular expression crossing JSX expression');
      while (index < source.length && /[A-Za-z]/.test(source[index])) index += 1;
      add('regex', null, tokenStart);
      continue;
    }
    const point = String.fromCodePoint(source.codePointAt(index));
    if (IDENTIFIER_START.test(point)) {
      const tokenStart = index;
      index += point.length;
      while (index < source.length) {
        const next = String.fromCodePoint(source.codePointAt(index));
        if (!IDENTIFIER_PART.test(next)) break;
        index += next.length;
      }
      add('identifier', source.slice(tokenStart, index), tokenStart);
      continue;
    }
    const tokenStart = index;
    const punctuation =
      MULTI_PUNCTUATORS.find((value) => source.startsWith(value, index)) ?? character;
    index += punctuation.length;
    if (character === '{') braceDepth += 1;
    if (character === '}' && braceDepth > 0) braceDepth -= 1;
    add('punctuation', punctuation, tokenStart);
  }
  if (stopAtBrace) throw new Error('unclosed template expression');
  return { tokens, index };
}
