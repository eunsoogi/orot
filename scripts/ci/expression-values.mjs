export const QUOTED = /^(?:'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"|`(?:[^`\\]|\\[\s\S])*`)$/;

/** Index just past the bracket that closes the one at `start`, reading over quoted text. */
function closing(text, start) {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (/['"`]/.test(char)) {
      for (index += 1; text[index] !== char; index++) {
        if (index >= text.length) throw new Error('Unclosed quote');
        if (text[index] === '\\') index += 1;
      }
    } else if (/[([{]/.test(char)) depth += 1;
    else if (/[)\]}]/.test(char) && --depth === 0) return index + 1;
  }
  throw new Error('Unclosed bracket');
}

/** Split text at top-level separators. */
function split(text, separator) {
  const pieces = [];
  let from = 0;
  for (let index = 0; index < text.length; index++) {
    if (/[([{]/.test(text[index])) index = closing(text, index) - 1;
    else if (/['"`]/.test(text[index])) index = quote(text, index);
    else if (text[index] === separator) {
      pieces.push(text.slice(from, index));
      from = index + 1;
    }
  }
  pieces.push(text.slice(from));
  return pieces.map((piece) => piece.trim()).filter(Boolean);
}

function quote(text, start) {
  let index = start + 1;
  while (index < text.length && text[index] !== text[start]) index += text[index] === '\\' ? 2 : 1;
  return index;
}

/** The arguments of the call whose bracket opens at `open`. */
export const callArguments = (text, open) =>
  split(text.slice(open + 1, closing(text, open) - 1), ',');

/** Functions with the range of their body, so that a parameter is traced to the calls that set it. */
export function functionsOf(text) {
  const found = [];
  const HEAD =
    /(?:(export\s+)?(?:async\s+)?function\s*(\w*)\s*|(?:(export\s+)?const\s+(\w+)\s*=\s*)?(?:async\s*)?(?<![\w$]))\(/g;
  for (const match of text.matchAll(HEAD)) {
    const open = match.index + match[0].length - 1;
    if (/\b(?:if|for|while|switch|catch)\s*$/.test(text.slice(Math.max(0, open - 9), open)))
      continue;
    const end = closing(text, open);
    const body = /^\s*(=>)?\s*(\{)?/.exec(text.slice(end));
    if (!body[1] && !body[2]) continue;
    const start = end + body[0].length;
    found.push({
      name: match[2] || match[4] || null,
      exported: Boolean(match[1] || match[3]),
      parameters: callArguments(text, open),
      start: open,
      end: body[2] ? closing(text, start - 1) : start + split(text.slice(start), ';')[0].length,
    });
  }
  return found;
}

/** Decide whether every value of an expression is written in this file, or forwarded whole from the
 * command line of a launcher whose callers write the command after `--`. Collects the values. */
export function shownValues(text, functions, literals) {
  const forwards = /['"]--['"]/.test(text);
  const shown = (expression, offset, seen = []) => {
    const value = expression.trim();
    if (QUOTED.test(value)) {
      if (/^`[\s\S]*\$\{|^"[\s\S]*#\{/.test(value)) return false;
      literals.push(value.slice(1, -1));
      return true;
    }
    if (/^(?:process\.execPath|__dir__|\d+)$/.test(value)) return true;
    if (value.startsWith('...')) return shown(value.slice(3), offset, seen);
    if (value.startsWith('[') && closing(value, 0) === value.length)
      return split(value.slice(1, -1), ',').every((item) => shown(item, offset, seen));
    const call = /^(?:[\w.]+\.)?(join|resolve|fileURLToPath)\(|^new (URL)\(/.exec(value);
    if (call && closing(value, call[0].length - 1) === value.length) {
      const parts = callArguments(value, call[0].length - 1);
      return parts.length > 0 && shown(call[2] ? parts[0] : parts.at(-1), offset, seen);
    }
    if (/^process\.argv(?:\.slice\(\d+\)|\[\d+\])*$/.test(value)) return forwards;
    const name = /^([A-Za-z_$][\w$]*)(?:\.slice\(\d+\)|\[\d+\])*$/.exec(value)?.[1];
    if (!name || seen.includes(name)) return false;
    return shownVariable(name, offset, [...seen, name]);
  };
  const shownVariable = (name, offset, seen) => {
    const owner = functions
      .filter(({ start, end }) => start <= offset && offset < end)
      .filter(({ parameters }) => parameters.some((one) => new RegExp(`\\b${name}\\b`).test(one)))
      .at(-1);
    if (owner) {
      const index = owner.parameters.indexOf(name);
      if (index < 0 || !owner.name || owner.exported) return false;
      const calls = [...text.matchAll(new RegExp(`(?<![\\w$.])${owner.name}\\b(\\s*\\()?`, 'g'))]
        // The definition itself names the function too.
        .filter((match) => !/(?:function|const)\s+$/.test(text.slice(0, match.index).slice(-12)));
      return calls.every((match) => {
        if (!match[1]) return false;
        const values = callArguments(text, match.index + match[0].length - 1);
        return values[index] === undefined || shown(values[index], match.index, seen);
      });
    }
    const uses = [
      ...text.matchAll(
        new RegExp(
          `(?<![\\w$.])${name}\\s*(?:[+?|&-]*=(?![=>])|\\.(?:push|unshift|splice)\\b)`,
          'g',
        ),
      ),
    ];
    return (
      uses.length === 1 &&
      /\b(?:const|let|var)\s+$/.test(text.slice(0, uses[0].index).slice(-7)) &&
      shown(split(text.slice(uses[0].index + uses[0][0].length), ';')[0], uses[0].index, seen)
    );
  };
  return shown;
}
