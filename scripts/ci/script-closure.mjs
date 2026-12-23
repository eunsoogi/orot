import { dirname, extname, join, normalize } from 'node:path';

const EXECUTABLE = new Set(['.mjs', '.cjs', '.js', '.ts', '.mts', '.sh']);
const RESOLVE_SUFFIXES = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.js',
  '.mjs',
  '.cjs',
  '/index.ts',
  '/index.js',
];
// Runtime imports only: `import type` and `export type` are erased before Node runs a module.
const IMPORT =
  /(?:\bimport\s*(?!type\b)[^'"();]*?\bfrom\s*|\bexport\s*(?!type\b)[^'"();]*?\bfrom\s*|\b(?:import|require(?:\s*\.\s*resolve)?)\s*\(\s*|\bimport\s+)/;
export const RELATIVE_IMPORT = new RegExp(IMPORT.source + /['"](\.{1,2}\/[^'"]+)['"]/.source, 'g');
export const PACKAGE_IMPORT = new RegExp(IMPORT.source + /['"]([^.'"][^'"]*)['"]/.source, 'g');
// Scripts name the repository files they read or run, such as hashed build inputs or a Node entry.
const REPOSITORY_PATH =
  /(?:^|[\s'"`/=(])((?:apps|packages|scripts|vendor)\/[\w@.+-]+(?:\/[\w@.+-]+)*\.[A-Za-z]+)(?=$|[\s'"`)\],;])/gm;

const toPosix = (path) => path.replaceAll('\\', '/');
export const inside = (path) => !path.startsWith('..') && !path.startsWith('/');
export const repositoryJoin = (...parts) => toPosix(normalize(join(...parts)));

export function resolveImport(paths, from, specifier) {
  const target = repositoryJoin(dirname(from), specifier);
  if (!inside(target)) return [];
  const found = RESOLVE_SUFFIXES.map((suffix) => target + suffix).find(
    (path) => paths.has(path) && extname(path),
  );
  // A deleted or renamed import target stays an input under the importer's spelling.
  return [found ?? target];
}

const SHELL_OR_NODE = new Set(['.sh', '.mjs', '.cjs', '.js']);

/**
 * Follow what script phases actually load. A file is either executed (a shell script, or a module
 * that Node runs, including TypeScript that Node imports directly) or only read as data, such as the
 * TypeScript sources the descriptor check transpiles in a sandbox with an explicit require map.
 * Executed files contribute their relative imports (executed) and the repository paths they name
 * (data, or executed when a shell script names them). Visits are tracked per mode, so a file first
 * seen as data and later imported is still followed; every reached path is an input either way.
 */
export function scriptPhaseClosure(files, entries) {
  const inputs = new Set();
  const executed = new Set();
  const pending = [...entries].map((path) => [path, SHELL_OR_NODE.has(extname(path))]);
  while (pending.length) {
    const [path, runs] = pending.pop();
    inputs.add(path);
    if (!runs || executed.has(path)) continue;
    executed.add(path);
    if (!EXECUTABLE.has(extname(path)) || !files.paths.has(path)) continue;
    const text = files.readFile(path);
    for (const match of text.matchAll(RELATIVE_IMPORT))
      for (const target of resolveImport(files.paths, path, match[1])) pending.push([target, true]);
    const shell = extname(path) === '.sh';
    for (const match of text.matchAll(REPOSITORY_PATH))
      pending.push([match[1], shell && SHELL_OR_NODE.has(extname(match[1]))]);
  }
  return inputs;
}
