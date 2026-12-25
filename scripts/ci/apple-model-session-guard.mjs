import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closing, tokenize } from './swift-source-tokens.mjs';

/** Simulator test products must not hold the real session. Any other flag can be on or off. */
const testProduct = (name, argument) =>
  name === 'OROT_TESTS' || (name === 'targetEnvironment' && argument === 'simulator') || undefined;

const not = (value) => (value === undefined ? undefined : !value);
const both = (a, b) => (a === false || b === false ? false : a && b);

/** A compilation condition in the Simulator test product: true, false, or undefined when not known. */
function evaluate(tokens) {
  let i = 0;
  const operator = (value) =>
    tokens[i]?.value === value && tokens[i + 1]?.value === value && Boolean((i += 2));
  const operand = () => {
    const token = tokens[i++];
    if (token?.value === '!') return not(operand());
    if (token?.value === '(') {
      const value = either();
      i += 1;
      return value;
    }
    if (token?.value === 'true' || token?.value === 'false') return token.value === 'true';
    if (tokens[i]?.value !== '(') return testProduct(token?.value);
    const end = closing(tokens, i);
    const argument = tokens.slice(i + 1, end).map(({ value }) => value);
    i = end + 1;
    return testProduct(token.value, argument.join(''));
  };
  const all = () => {
    let value = operand();
    while (operator('&')) value = both(value, operand());
    return value;
  };
  const either = () => {
    let value = all();
    while (operator('|')) value = not(both(not(value), not(all())));
    return value;
  };
  const value = either();
  // A condition that this reader does not understand counts as compiled.
  return i === tokens.length ? value : undefined;
}

/** True when a token or any nested string interpolation expression names `LanguageModelSession`. */
function tokenNamesSession(token) {
  if (token.type === 'word') return token.value === 'LanguageModelSession';
  if (token.type === 'string' && Array.isArray(token.parts))
    return token.parts.some(
      (part) => typeof part === 'object' && part.expr?.some(tokenNamesSession),
    );
  return false;
}

/** Lines that name `LanguageModelSession` where the Simulator test product can compile them. */
export function unguardedModelSessions(source) {
  const tokens = tokenize(source);
  const blocks = [];
  const lines = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    const directive = tokens[i].nl && tokens[i].value === '#' ? tokens[i + 1]?.value : undefined;
    if (['if', 'elseif', 'else', 'endif'].includes(directive)) {
      let end = i + 2;
      while (end < tokens.length && !tokens[end].nl) end += 1;
      if (directive === 'if') blocks.push({ remaining: true });
      const block = blocks.at(-1);
      if (directive === 'endif') blocks.pop();
      else if (block) {
        const value = directive === 'else' ? true : evaluate(tokens.slice(i + 2, end));
        block.compiled = both(block.remaining, value);
        block.remaining = both(block.remaining, not(value));
      }
      i = end - 1;
    } else if (tokenNamesSession(tokens[i]) && blocks.every(({ compiled }) => compiled !== false))
      lines.add(tokens[i].line);
  }
  return [...lines];
}

/** Every use across the given app-target source roots that would enter the Simulator test product. */
export function unguardedModelSessionUses(roots) {
  const list = Array.isArray(roots) ? roots : [roots];
  return list.flatMap((root) =>
    readdirSync(root, { recursive: true })
      .filter((name) => name.endsWith('.swift'))
      .sort()
      .flatMap((name) =>
        unguardedModelSessions(readFileSync(join(root, name), 'utf8')).map(
          (line) => `${join(root, name)}:${line}`,
        ),
      ),
  );
}
