import { shellReferences } from './shell-references.mjs';

const RUN = /^( *)(?:- +)?run:[ \t]*(.*)\n((?:(?:\1 +.*|[ \t]*)(?:\n|$))*)/gm;
const SHELL = /^\s*(?:- +)?shell:\s*(?!(?:bash|sh)\s*(?:#.*)?$)(\S.*)$/m;
// Options that make an interpreter load a file before the program it is given.
const PRELOAD = /\b(?:RUBYOPT|NODE_OPTIONS|BASH_ENV|RUBYLIB|PYTHONSTARTUP)['"]?\s*[:=]\s*(.*)/g;

/** The shell text of every `run` step. */
function runSteps(text) {
  return [...text.matchAll(RUN)].map(([, , first, rest]) => {
    const block = /^([|>])[-+\d]*\s*(?:#.*)?$/.exec(first);
    if (!block) {
      const value = [first, ...rest.split('\n').map((line) => line.trim())].join(' ').trim();
      const quoted = /^'([\s\S]*)'$/.exec(value) ?? /^"([\s\S]*)"$/.exec(value);
      return quoted ? quoted[1].replaceAll("''", "'").replaceAll('\\"', '"') : value;
    }
    const indent = /^ */.exec(rest.split('\n').find((line) => line.trim()) ?? '')[0].length;
    const lines = rest.split('\n').map((line) => line.slice(indent));
    return lines.join(block[1] === '>' ? ' ' : '\n');
  });
}

/** Files that interpreters load because of their environment. */
export function preloadReferences(text) {
  return [...text.matchAll(PRELOAD)]
    .map(([, value]) => value.trim())
    .filter(
      (value) => /[/$]/.test(value) && !/\/[\w.@+-]+\.(?:rb|js|cjs|mjs|sh)['"]?[\s}]*$/.test(value),
    )
    .map((value) => `preloads ${value}`);
}

/** What the steps of a workflow or local action run, and what they may run without showing the name. */
export function workflowReferences(text) {
  const names = new Set();
  const unresolved = [];
  for (const step of runSteps(text)) {
    const read = shellReferences(step);
    read.names.forEach((name) => names.add(name));
    unresolved.push(...read.unresolved);
  }
  const shell = SHELL.exec(text)?.[1];
  if (shell) unresolved.push(`uses shell ${shell}`);
  return { names, unresolved };
}
