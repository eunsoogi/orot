import { QUOTED, callArguments, functionsOf, shownValues } from './expression-values.mjs';
import { DATA_PROGRAMS, SHELLS, fileNames, shellReferences } from './shell-references.mjs';

// Names the launching module without this file itself looking like one that launches programs.
const LAUNCHER = 'child' + '_process';
const LAUNCHER_IMPORT = new RegExp(
  `import\\s*\\{([^}]*)\\}\\s*from\\s*['"](?:node:)?${LAUNCHER}['"]`,
  'g',
);
const LOAD = /(?<![\w$.])(?:import|require|require\s*\.\s*resolve|import\.meta\.resolve)\s*\(/g;
const LITERAL_ARGUMENT = /^\s*(['"])[^'"\\]*\1\s*,?\s*(?:\)|[{[\w])/;
// Ways to load code that hide the file name from the text.
const HIDDEN_LOAD =
  /\bcreateRequire\b(?!\w)|\bnew\s+(?:Worker|Function)\s*\(|(?<![\w$.])eval\s*\(|\bregisterHooks\b|\bmodule\.register\b/;
const COMMENT_LINE = /^[ \t]*(?:\/\/|\/\*|\*(?:[ \t/]|$)).*$/gm;

/** Check each launched program. Its name and arguments must be shown unless it only handles data. */
function launches(text, sinks, names, unresolved) {
  if (!sinks.size) return;
  const functions = functionsOf(text);
  for (const [sink, original] of sinks) {
    for (const match of text.matchAll(
      new RegExp(`(?<![\\w$.'"])${sink}\\b(?:(\\s*\\()|(?=\\s*(?:[^\\w\\s'"]|$)))`, 'g'),
    )) {
      if (!match[1]) {
        unresolved.push(`passes ${sink}`);
        continue;
      }
      const [program = '', ...rest] = callArguments(text, match.index + match[0].length - 1);
      const wrapped = /^['"]xcrun['"]$/.test(program) && /^\[\s*('\w+')/.exec(rest[0] ?? '')?.[1];
      const literal = QUOTED.test(program)
        ? (wrapped || program).slice(1, -1).split('/').at(-1)
        : null;
      if (DATA_PROGRAMS.has(literal)) continue;
      const literals = [];
      const shown = shownValues(text, functions, literals);
      // A program compiled by this file gets data, not the name of something to run.
      const built = /^\w+$/.test(program) && new RegExp(`'-o',\\s*${program}\\b`).test(text);
      const given = [
        program,
        ...rest.slice(0, 1).filter((value) => !built && !value.startsWith('{')),
      ];
      if (!given.every((value) => shown(value, match.index))) {
        unresolved.push(`launches ${program.slice(0, 60)}`);
        continue;
      }
      literals.flatMap(fileNames).forEach((name) => names.add(name));
      const shell =
        /^exec(?:Sync)?$/.test(original) ||
        literals.some((value) => SHELLS.has(value.split('/').at(-1)));
      for (const value of shell ? literals.filter((one) => /\s/.test(one)) : []) {
        const inner = shellReferences(value);
        inner.names.forEach((name) => names.add(name));
        unresolved.push(...inner.unresolved);
      }
    }
  }
}

/** What a Node module loads or launches without showing the file name, and the names it launches. */
export function moduleReferences(source) {
  const text = source.replace(COMMENT_LINE, '');
  const names = new Set();
  const unresolved = [];
  for (const match of text.matchAll(LOAD)) {
    const from = match.index + match[0].length;
    // A group in a regular expression, as in /import (?:A|B)/, is not a call.
    if (text.startsWith('?', from)) continue;
    if (LITERAL_ARGUMENT.test(text.slice(from, from + 500))) continue;
    // A method or stub named like the loader is a definition, not a call.
    if (/^[\w\s,]*\)\s*\{/.test(text.slice(from, from + 200))) continue;
    unresolved.push('computed import');
  }
  if (HIDDEN_LOAD.test(text)) unresolved.push('hidden import');
  const sinks = new Map();
  const body = text.replace(LAUNCHER_IMPORT, (_, bindings) => {
    for (const binding of bindings
      .split(',')
      .map((one) => one.trim())
      .filter(Boolean)) {
      const [original, local = original] = binding.split(/\s+as\s+/);
      sinks.set(local, original);
    }
    return '';
  });
  if (body.includes(LAUNCHER)) unresolved.push(`unclear use of ${LAUNCHER}`);
  // An alias, such as an injectable default, launches programs like the original.
  const direct = body.replace(
    /\b(\w+)\s*=\s*(?:promisify\()?(\w+)\b(?!\s*[(.])\)?/g,
    (whole, alias, sink) => {
      if (!sinks.has(sink)) return whole;
      sinks.set(alias, sinks.get(sink));
      return '';
    },
  );
  try {
    launches(direct, sinks, names, unresolved);
  } catch (error) {
    unresolved.push(error.message);
  }
  return { names, unresolved };
}
