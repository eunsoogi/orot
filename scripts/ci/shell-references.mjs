import { UNKNOWN, shellCommands } from './shell-commands.mjs';

const RESERVED = new Set([
  'if',
  'then',
  'elif',
  'else',
  'while',
  'until',
  'do',
  '!',
  '{',
  '}',
  'time',
]);
const DECLARATIONS = new Set(['local', 'export', 'readonly', 'declare', 'typeset']);
// These run the command that follows them.
const WRAPPERS = new Set([
  'exec',
  'command',
  'builtin',
  'env',
  'nohup',
  'nice',
  'sudo',
  'xargs',
  'xcrun',
]);
export const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const INTERPRETERS = new Set([
  ...SHELLS,
  'source',
  '.',
  'node',
  'ruby',
  'perl',
  'python',
  'python3',
]);
const INLINE_CODE = /^-(?:[a-z]*[cep]|-eval|-print)$/;
const LOADED_BY_OPTION = /^(?:-r|--require|--import|--loader|--experimental-loader)$/;
// Programs that read or write what they are given but never run it, so an unknown argument is only data.
// Any other program must have arguments the text shows.
export const DATA_PROGRAMS = new Set(
  (
    ': [ test true false echo printf read set shift exit return cd pwd umask unset wait kill sleep type ' +
    'mkdir mktemp rmdir rm cp mv ln touch chmod cat tee head tail cut tr sort uniq wc grep sed diff cmp ' +
    'basename dirname stat ls id uname date hostname shasum plutil defaults sw_vers git curl tar unzip ' +
    'jq pod xcodebuild swiftc clang clang++ simctl actool PlistBuddy mdutil break continue done fi esac'
  ).split(' '),
);
const MAX_VALUES = 256;

/** Every value a word can have, or a value holding UNKNOWN where the text does not show it. */
function valuesOf(word, variables, seen = new Set()) {
  let values = [''];
  for (const part of word.parts) {
    let choices = [part];
    if (part.pattern) choices = [UNKNOWN];
    else if (part.name) {
      const assigned = seen.has(part.name) ? null : variables.get(part.name);
      choices = assigned
        ? assigned.flatMap((entry) =>
            entry === UNKNOWN
              ? [UNKNOWN]
              : valuesOf(entry, variables, new Set([...seen, part.name])),
          )
        : [UNKNOWN];
    }
    values = [...new Set(values.flatMap((value) => choices.map((choice) => value + choice)))];
    if (values.length > MAX_VALUES) return [UNKNOWN];
  }
  return values;
}

/** Record `name=value` and return whether the word is an assignment. */
function assign(word, variables) {
  const [, name, append] = /^(\w+)(\+?)=/.exec(word.raw) ?? [];
  if (!name) return false;
  const parts = [];
  let skip = name.length + append.length + 1;
  for (const part of word.parts) {
    if (skip > 0 && typeof part === 'string') {
      parts.push(part.slice(skip));
      skip -= part.length;
    } else parts.push(part);
  }
  const value = append ? UNKNOWN : { parts: parts.filter((part) => part !== '') };
  variables.set(name, [...(variables.get(name) ?? []), value]);
  return true;
}

/** Split off what surrounds a command, recording the variables it sets. */
function commandWords({ words }, variables) {
  let rest = words;
  while (rest.length && RESERVED.has(rest[0].raw)) rest = rest.slice(1);
  const head = rest[0]?.raw;
  if (head === 'for' || head === 'select') {
    if (!rest[1]) return [];
    const listed = rest[2]?.raw === 'in' ? rest.slice(3) : [UNKNOWN];
    variables.set(rest[1].raw, [...(variables.get(rest[1].raw) ?? []), ...listed]);
    return [];
  }
  if (head === 'read' || head === 'mapfile' || head === 'readarray') {
    for (const { raw } of rest.slice(1)) if (/^\w+$/.test(raw)) variables.set(raw, [UNKNOWN]);
  }
  if (DECLARATIONS.has(head)) {
    rest.slice(1).forEach((word) => assign(word, variables));
    return [];
  }
  while (rest.length && assign(rest[0], variables)) rest = rest.slice(1);
  return rest;
}

const tail = (value) => value.slice(value.lastIndexOf('/') + 1);

/** The names a value may stand for. Node and Ruby add the extension to a name without one. */
export function fileNames(value) {
  return value
    .split(/\s+/)
    .map(tail)
    .filter(Boolean)
    .flatMap((name) =>
      /^[\w@][\w@+-]*$/.test(name)
        ? [name, ...['.js', '.cjs', '.mjs', '.rb', '.sh'].map((end) => name + end)]
        : [name],
    );
}

/**
 * Return the names of the files that shell text runs, and what it may run without showing the name.
 * A name is known when its last path segment is literal or built only from literal values. Directories
 * may be unknown, because callers match files by name.
 */
export function shellReferences(text) {
  const names = new Set();
  const unresolved = [];
  let commands;
  try {
    commands = shellCommands(text);
  } catch (error) {
    return { names, unresolved: [error.message] };
  }
  const variables = new Map();
  const lines = commands.map((command) => ({ command, words: commandWords(command, variables) }));
  const fail = (word, reason) => {
    unresolved.push(`${reason} ${word?.raw ?? ''}`.trim());
    return null;
  };
  const known = (word, reason, named = (value) => [tail(value)]) => {
    const values = valuesOf(word, variables).map(tail);
    if (values.some((value) => value.includes(UNKNOWN))) return fail(word, reason);
    values.flatMap(named).forEach((name) => names.add(name));
    return values;
  };
  const inspect = (words, command) => {
    if (!words.length) return;
    const [first, ...args] = words;
    // A script that runs its arguments relies on callers to write the command after `--`.
    if (/^"?\$@"?$/.test(first.raw) && /['"]--['"]/.test(text)) return;
    // Xcode supplies this variable as the Node executable.
    const node = /^"?\$\{?NODE_BINARY\}?"?$/.test(first.raw);
    const programs = node ? ['node'] : known(first, 'runs');
    if (!programs) return;
    const separator = args.findIndex((word) => word.raw === '--');
    for (const program of programs) {
      if (program === 'eval') {
        args.forEach((word) => fail(word, 'evaluates'));
      } else if (program === 'trap') {
        if (args[0] && args[0].raw !== '-') inspectText(args[0]);
      } else if (program === 'find') {
        const run = args.findIndex((word) => /^-(?:exec|ok)(?:dir)?$/.test(word.raw));
        if (run >= 0) inspect(args.slice(run + 1), command);
      } else if (WRAPPERS.has(program)) {
        inspectWrapped(program, args, command);
      } else if (INTERPRETERS.has(program)) {
        interpret(program, args, command);
      } else if (!DATA_PROGRAMS.has(program)) {
        // A repository script checks its own use of its arguments; others may run any of them.
        const script = /\.\w+$/.test(program);
        if (!script && !declared.has(program)) args.forEach((word) => known(word, 'passes'));
        else if (separator >= 0) inspect(args.slice(separator + 1), command);
      }
    }
  };
  const inspectWrapped = (program, args, command) => {
    let rest = args;
    while (rest.length && (/^-/.test(rest[0].raw) || /^\w+=/.test(rest[0].raw))) {
      if (program === 'command' && /^-[vV]$/.test(rest[0].raw)) return;
      rest = rest.slice(
        /^(?:--sdk|--toolchain|-[nuPIL])$/.test(rest[0].raw) && program !== 'sudo' ? 2 : 1,
      );
    }
    if (program === 'xargs') rest = [...rest, { raw: 'standard input', parts: [UNKNOWN] }];
    inspect(rest, command);
  };
  /** A word that is itself shell text. Its variables keep the values they have here. */
  const inspectText = (word) => {
    const inner = word.raw.replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\\(["\\$`])/g, '$1');
    try {
      for (const nested of shellCommands(inner)) inspect(commandWords(nested, variables), nested);
    } catch (error) {
      unresolved.push(error.message);
    }
  };
  const interpret = (program, args, command) => {
    let index = 0;
    for (; /^-./.test(args[index]?.raw ?? ''); index += 1) {
      const { raw } = args[index];
      if (raw === '--version') return;
      if (raw === '--') continue;
      if (LOADED_BY_OPTION.test(raw)) index += 1;
      if (INLINE_CODE.test(raw)) {
        const code = args[index + 1];
        if (!code) return fail(args[index], 'runs');
        if (!SHELLS.has(program)) {
          if (valuesOf(code, variables).some((value) => value.includes(UNKNOWN)))
            fail(code, 'evaluates');
          return;
        }
        return inspectText(code);
      }
      if (args[index]) known(args[index], 'loads', fileNames);
    }
    const operand = args[index];
    if (!operand || operand.raw === '-') {
      if (SHELLS.has(program) || command.heredoc === null)
        fail(command.words[0], 'runs the input of');
      return;
    }
    const scripts = known(operand, 'runs', fileNames);
    const rest = args.slice(index + 1);
    const separator = rest.findIndex((word) => word.raw === '--');
    if (separator >= 0) inspect(rest.slice(separator + 1), command);
    // A shell helper may run the script it is given, as React Native's with-environment.sh does.
    else if (scripts && SHELLS.has(program)) rest.forEach((word) => known(word, 'passes'));
  };
  const declared = new Set();
  for (const match of text.matchAll(/^\s*(?:function\s+)?([\w-]+)\s*\(\s*\)/gm))
    declared.add(match[1]);
  for (const { command, words } of lines) inspect(words, command);
  return { names, unresolved };
}
