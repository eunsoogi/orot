// A small reader for the shell text of scripts, workflow steps and Xcode script phases. It splits text
// into commands and words, keeping unknown parts marked, and throws on text it cannot read.

/** Marks a part whose value the text does not show, such as "$1" or "$(mktemp)". */
export const UNKNOWN = '\0';
const SPACE = /[ \t\r]/;
const WORD_END = /[\s;&|<>()]/;
const OPENING = new Set([
  'if',
  'elif',
  'then',
  'else',
  'while',
  'until',
  'do',
  '!',
  '{',
  'for',
  'time',
]);
const HEREDOC = /^<<(-?)[ \t]*(['"\\]?)([\w-]+)['"]?/;

/** Index just past the bracket that closes the one opened before `start`. */
function closing(text, start, open, close) {
  let depth = 1;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (char === '\\') index += 1;
    else if (char === "'" && close === ')') index = text.indexOf("'", index + 1);
    else if (char === '"') index = quoteEnd(text, index + 1);
    else if (char === open) depth += 1;
    else if (char === close && --depth === 0) return index + 1;
    if (index < 0) break;
  }
  throw new Error('Unclosed shell expansion');
}

function quoteEnd(text, start) {
  for (let index = start; index < text.length; index++) {
    if (text[index] === '\\') index += 1;
    else if (text[index] === '"') return index;
    else if (text.startsWith('$(', index)) index = closing(text, index + 2, '(', ')') - 1;
    else if (text.startsWith('${', index)) index = closing(text, index + 2, '{', '}') - 1;
  }
  throw new Error('Unclosed shell quote');
}

/** Read one `$` or backtick expansion. Substituted commands are queued as further text. */
function expansion(text, index, nested) {
  if (text[index] === '`') {
    const end = text.indexOf('`', index + 1);
    if (end < 0) throw new Error('Unclosed shell substitution');
    nested.push(text.slice(index + 1, end));
    return { end: end + 1, part: UNKNOWN };
  }
  const github = /^\$\{\{[\s\S]*?\}\}/.exec(text.slice(index, index + 500));
  if (github) return { end: index + github[0].length, part: UNKNOWN };
  if (text.startsWith('$((', index))
    return { end: closing(text, index + 2, '(', ')'), part: UNKNOWN };
  if (text.startsWith('$(', index)) {
    const end = closing(text, index + 2, '(', ')');
    nested.push(text.slice(index + 2, end - 1));
    return { end, part: UNKNOWN };
  }
  if (text.startsWith('${', index)) {
    const end = closing(text, index + 2, '{', '}');
    const body = text.slice(index + 2, end - 1);
    if (/^\w+$/.test(body)) return { end, part: { name: body } };
    embedded(body, nested);
    return { end, part: UNKNOWN };
  }
  const name = /^\$(\w+|[@*#?$!-])/.exec(text.slice(index, index + 200))?.[1];
  if (!name) return { end: index + 1, part: '$' };
  return { end: index + 1 + name.length, part: { name } };
}

/** Queue the commands substituted inside text that is not split into words. */
function embedded(text, nested) {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\\') index += 1;
    else if (/[$`]/.test(text[index])) index = expansion(text, index, nested).end - 1;
  }
}

/** Read one word. `parts` holds literal text, UNKNOWN, or a named variable. */
function readWord(text, start, nested) {
  const parts = [];
  let index = start;
  const quoted = (end) => {
    while (index < end) {
      if (text[index] === '\\') {
        parts.push(
          /["\\$`]/.test(text[index + 1]) ? text[index + 1] : text.slice(index, index + 2),
        );
        index += 2;
      } else if (text[index] === '$' || text[index] === '`') {
        const read = expansion(text, index, nested);
        parts.push(read.part);
        index = read.end;
      } else parts.push(text[index++]);
    }
  };
  while (index < text.length && !WORD_END.test(text[index])) {
    const char = text[index];
    if (char === '\\') {
      if (text[index + 1] !== '\n') parts.push(text[index + 1] ?? '');
      index += 2;
    } else if (char === "'") {
      const end = text.indexOf("'", index + 1);
      if (end < 0) throw new Error('Unclosed shell quote');
      parts.push(text.slice(index + 1, end));
      index = end + 1;
    } else if (char === '"') {
      index += 1;
      quoted(quoteEnd(text, index));
      index += 1;
    } else if (char === '$' && /['"]/.test(text[index + 1] ?? '')) index += 1;
    else if (char === '$' || char === '`') quoted(index + 1);
    else {
      // An unquoted pattern stands for names that the text does not show.
      const pattern = /[*?[{]/.test(char) && !WORD_END.test(text[index + 1] ?? ' ');
      parts.push(pattern ? { pattern: char } : char);
      index += 1;
    }
  }
  return { parts, raw: text.slice(start, index), end: index };
}

/** Split shell text, with everything it substitutes, into commands: `{ words, operator, heredoc }`. */
export function shellCommands(source) {
  const commands = [];
  const texts = [source];
  while (texts.length) readCommands(texts.pop(), commands, texts);
  return commands;
}

function readCommands(text, commands, nested) {
  let words = [];
  let heredocs = [];
  let index = 0;
  let test = false;
  let redirect = false;
  let pipe = false;
  let cases = 0;
  let pattern = false;
  let current = { heredoc: null };
  const finish = (operator) => {
    if (words.length) commands.push(Object.assign(current, { words, piped: pipe }));
    pipe = operator === '|' || operator === '|&';
    [words, current, redirect] = [[], { heredoc: null }, false];
  };
  while (index < text.length) {
    const char = text[index];
    if (SPACE.test(char)) index += 1;
    else if (char === '\\' && text[index + 1] === '\n') index += 2;
    else if (char === '#') while (index < text.length && text[index] !== '\n') index += 1;
    else if (char === '\n') {
      index += 1;
      for (const { command, end, tabs, expands } of heredocs) {
        const from = index;
        for (;;) {
          if (index >= text.length) throw new Error('Unclosed shell here-document');
          const stop = text.indexOf('\n', index);
          const line = text.slice(index, stop < 0 ? text.length : stop);
          index = stop < 0 ? text.length : stop + 1;
          if ((tabs ? line.replace(/^\t+/, '') : line) === end) break;
        }
        command.heredoc = text.slice(from, index);
        if (expands) embedded(command.heredoc, nested);
      }
      heredocs = [];
      if (!test && !pattern) finish('\n');
    } else if (/[<>]/.test(char)) {
      const here = text.startsWith('<<<', index)
        ? null
        : HEREDOC.exec(text.slice(index, index + 200));
      if (/^[<>]\(/.test(text.slice(index, index + 2))) {
        const end = closing(text, index + 2, '(', ')');
        nested.push(text.slice(index + 2, end - 1));
        index = end;
      } else if (here) {
        heredocs.push({ command: current, end: here[3], tabs: here[1] !== '', expands: !here[2] });
        index += here[0].length;
      } else {
        index += /^(?:<<<|>>|<>|>\||[<>]&|[<>])/.exec(text.slice(index))[0].length;
        redirect = !test;
      }
    } else if (text.startsWith('((', index) && words.every(({ raw }) => OPENING.has(raw))) {
      const end = closing(text, index + 1, '(', ')');
      embedded(text.slice(index, end), nested);
      index = end;
    } else if (/[;&|()]/.test(char)) {
      const operator = /^(?:;;&?|;&|&&|\|\||\|&|&>>?|.)/.exec(text.slice(index))[0];
      index += operator.length;
      if (operator.startsWith('&>')) redirect = true;
      else if (test) continue;
      else if (pattern) pattern = operator !== ')';
      else {
        finish(operator);
        pattern = cases > 0 && operator.startsWith(';;');
      }
    } else {
      const word = readWord(text, index, nested);
      index = word.end;
      if (/^\w+\+?=$/.test(word.raw) && text[index] === '(') {
        const end = closing(text, index + 1, '(', ')');
        embedded(text.slice(index + 1, end - 1), nested);
        word.parts.push(UNKNOWN);
        index = end;
      }
      if (test) test = word.raw !== ']]';
      else if (pattern) {
        if (word.raw === 'esac') [cases, pattern] = [cases - 1, false];
      } else if (redirect) {
        redirect = false;
      } else if (/^\d+$/.test(word.raw) && /[<>]/.test(text[index] ?? '')) continue;
      else if (word.raw === '[[' && words.every(({ raw }) => OPENING.has(raw))) test = true;
      else if (word.raw === 'esac' && !words.length) cases -= 1;
      else {
        words.push(word);
        if (word.raw === 'in' && words[0].raw === 'case')
          [cases, pattern, words] = [cases + 1, true, []];
      }
    }
  }
  if (test || heredocs.length) throw new Error('Unfinished shell text');
  finish('');
}
