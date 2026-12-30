import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listMobileTestFiles,
  resolveActiveDirectFileReaders,
} from './mobile-direct-reader-inventory.mjs';
import { scanModuleSpecifiers } from './runtime-test-import-syntax.mjs';
import { referencedCandidates } from './runtime-test-imports.mjs';
import { SOURCE_EXTENSIONS } from './runtime-test-paths.mjs';
import { scanRegion } from './runtime-test-tokenizer.mjs';
import { readRuntimeWorkspace } from './runtime-test-workspace.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const JEST_CONFIG = 'apps/mobile/jest.config.js';
// Started programs and file reads have inputs that the import graph cannot list. Creating, writing
// and removing a temporary database does not, so only the reading functions of `fs` count.
const PROGRAM_MODULE = /^(?:node:)?(?:child_process|worker_threads|module|vm)$/;
const FILE_MODULE = /^(?:node:)?fs(?:\/promises)?$/;
const FILE_READ =
  /^(?:readFile|readdir|read|readv|createReadStream|open|openAsBlob|opendir|glob|cp|copyFile|readlink|realpath|l?stat|exists|access|watch|watchFile)(?:Sync)?$/;
const isCode = (path) => SOURCE_EXTENSIONS.has(extname(path));

function readTree(root, revision) {
  const output = execFileSync('git', ['ls-tree', '-rz', '--name-only', '--full-tree', revision], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return new Set(output.split('\0').filter(Boolean));
}

/** Read the same literal edges and direct file/program operations used for reader discovery. */
export function scanInputs(source) {
  const parsed = scanModuleSpecifiers(source);
  const { tokens } = scanRegion(source);
  const names = ({ type }) => type === 'identifier' || type === 'string' || type === 'template';
  const readsFiles =
    tokens.some(
      (token) => names(token) && PROGRAM_MODULE.test(token.value) && token.type !== 'identifier',
    ) ||
    (tokens.some((token) => token.type !== 'identifier' && FILE_MODULE.test(token.value)) &&
      tokens.some((token) => names(token) && FILE_READ.test(token.value)));
  const literals = new Set();
  for (const token of tokens) {
    // Jest resolves names in jest.mock and similar calls, so any literal may name a module.
    if (['string', 'template'].includes(token.type) && token.value !== null)
      if (/^(?:\.{1,2}(?:\/|$)|@)/.test(token.value)) literals.add(token.value);
  }
  return { literals: [...literals], required: parsed.specifiers, readsFiles };
}

function buildGraph(root, tree) {
  const files = [...tree.keys()].filter(
    (path) => /^(?:apps\/mobile|packages|scripts)\//.test(path) && isCode(path),
  );
  const candidates = new Set(files);
  const workspace = readRuntimeWorkspace(root);
  const nodes = new Map();
  const visit = (path) => {
    if (nodes.has(path)) return nodes.get(path);
    const node = { edges: [], readsFiles: false };
    nodes.set(path, node);
    let scanned;
    try {
      scanned = scanInputs(readFileSync(join(root, path), 'utf8'));
    } catch {
      return node;
    }
    node.readsFiles = scanned.readsFiles;
    const edges = new Set();
    for (const literal of new Set([...scanned.literals, ...scanned.required])) {
      const targets = referencedCandidates(literal, path, root, workspace, candidates);
      for (const target of targets) edges.add(target);
    }
    edges.delete(path);
    node.edges = [...edges].map(visit);
    return node;
  };
  return visit;
}

function setupFiles(root, tree) {
  const { tokens } = scanRegion(readFileSync(join(root, JEST_CONFIG), 'utf8'));
  const files = tokens
    .filter((token) => token.type === 'string')
    .map((token) => `apps/mobile/${token.value}`)
    .filter((path) => tree.has(path) && isCode(path));
  if (!files.length) throw new Error('Jest setup files could not be listed');
  return files;
}

/** Find every test whose actual import/setup closure reads files or starts a program.
 * These tests retain their direct-reader disposition in the qualified selector.
 */
export function mobileTestInputs({ root = ROOT, revision = 'HEAD' }) {
  const tree = readTree(root, revision);
  const visit = buildGraph(root, tree);
  const setup = setupFiles(root, tree).map(visit);
  const tests = listMobileTestFiles(root);
  const readers = new Set(resolveActiveDirectFileReaders(root, tests));
  const fileReaders = [];
  for (const test of tests) {
    const seen = new Set();
    const pending = [visit(test), ...setup];
    let readsFiles = readers.has(test);
    while (pending.length && !readsFiles) {
      const node = pending.pop();
      if (seen.has(node)) continue;
      seen.add(node);
      readsFiles = node.readsFiles;
      for (const edge of node.edges) if (!seen.has(edge)) pending.push(edge);
    }
    if (readsFiles) fileReaders.push(test);
  }
  return { fileReaders, tests };
}
