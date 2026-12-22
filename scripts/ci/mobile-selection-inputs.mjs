import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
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
const INPUTS_VERSION = 1;
const JEST_CONFIG = 'apps/mobile/jest.config.js';
const JEST_LOADERS =
  /^(?:mock|doMock|unmock|dontMock|setMock|requireActual|requireMock|unstable_mockModule|createMockFromModule|genMockFromModule|importActual)$/;
// Started programs and file reads have inputs that the import graph cannot list. Creating, writing
// and removing a temporary database does not, so only the reading functions of `fs` count.
const PROGRAM_MODULE = /^(?:node:)?(?:child_process|worker_threads|module|vm)$/;
const FILE_MODULE = /^(?:node:)?fs(?:\/promises)?$/;
const FILE_READ =
  /^(?:readFile|readdir|read|readv|createReadStream|open|openAsBlob|opendir|glob|cp|copyFile|readlink|realpath|l?stat|exists|access|watch|watchFile)(?:Sync)?$/;
export const READS_FILES = 'reads-files-or-starts-programs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const isCode = (path) => SOURCE_EXTENSIONS.has(extname(path));

/** Source whose content is attributed to the tests that import it; every other input is shared. */
export function isAttributedSource(path) {
  return (
    /^(?:apps\/mobile|packages\/[^/]+)\/src\//.test(path) &&
    isCode(path) &&
    !path.includes('/__mocks__/')
  );
}

const isProse = (path) => path.startsWith('docs/') || /^[^/]+\.md$/.test(path);

function readTree(root, revision) {
  const output = execFileSync('git', ['ls-tree', '-rz', '--full-tree', revision], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return new Map(
    output
      .split('\0')
      .filter(Boolean)
      .map((entry) => {
        const [identity, path] = entry.split('\t');
        return [path, identity];
      }),
  );
}

/** Shared inputs: tools, configuration, fixtures and assets, plus every attributed file name. */
export function sharedInputDigest(tree) {
  const hash = createHash('sha256');
  for (const path of [...tree.keys()].sort()) {
    if (isProse(path)) continue;
    // Adding, deleting or renaming any source can change module resolution for unrelated tests.
    hash.update(`${path}\0${isAttributedSource(path) ? '' : tree.get(path)}\0`);
  }
  return hash.digest('hex');
}

/** Read literal module edges, and report why a file's inputs cannot be listed statically. */
export function scanInputs(source) {
  const parsed = scanModuleSpecifiers(source);
  const { tokens } = scanRegion(source);
  let opaque = parsed.unknownReason;
  const literals = new Set();
  const names = ({ type, value }) =>
    type === 'identifier' || type === 'string' || type === 'template';
  if (
    tokens.some(
      (token) => names(token) && PROGRAM_MODULE.test(token.value) && token.type !== 'identifier',
    ) ||
    (tokens.some((token) => token.type !== 'identifier' && FILE_MODULE.test(token.value)) &&
      tokens.some((token) => names(token) && FILE_READ.test(token.value)))
  )
    opaque = READS_FILES;
  tokens.forEach((token, index) => {
    if (['string', 'template'].includes(token.type) && token.value !== null) {
      // Jest resolves names in jest.mock and similar calls, so any literal may name a module.
      if (/^(?:\.{1,2}(?:\/|$)|@)/.test(token.value)) literals.add(token.value);
    }
    if (token.type !== 'identifier' || !JEST_LOADERS.test(token.value)) return;
    if (tokens[index - 1]?.value !== '.') return;
    let open = index + 1;
    if (tokens[open]?.value === '<')
      while (
        open < tokens.length &&
        !(tokens[open].value === '(' && tokens[open - 1].value === '>')
      )
        open += 1;
    const argument = tokens[open + 1];
    if (
      tokens[open]?.value === '(' &&
      !(['string', 'template'].includes(argument?.type) && argument.value !== null)
    )
      opaque ??= 'dynamic-jest-module';
  });
  return { literals: [...literals], required: parsed.specifiers, opaque: opaque ?? null };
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
    const node = { path, edges: [], opaque: null };
    nodes.set(path, node);
    let scanned;
    try {
      scanned = scanInputs(readFileSync(join(root, path), 'utf8'));
    } catch {
      node.opaque = 'unparsed-source';
      return node;
    }
    node.opaque = scanned.opaque;
    const edges = new Set();
    for (const literal of new Set([...scanned.literals, ...scanned.required])) {
      const targets = referencedCandidates(literal, path, root, workspace, candidates);
      for (const target of targets) edges.add(target);
      if (
        !targets.length &&
        literal.startsWith('.') &&
        scanned.required.includes(literal) &&
        !existsSync(join(root, dirname(path), literal))
      )
        node.opaque ??= 'unresolved-import';
    }
    edges.delete(path);
    node.edges = [...edges].map(visit);
    return node;
  };
  visit.nodes = nodes;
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

/** Name the runtime that produced or would repeat a result; null when the runner is unknown. */
export function runtimeIdentity(env = process.env) {
  if (!env.ImageOS || !env.ImageVersion) return null;
  return {
    node: process.versions.node,
    arch: process.arch,
    image: `${env.ImageOS}-${env.ImageVersion}`,
    timezone: env.TZ ?? '',
  };
}

/**
 * Digest each mobile test's complete inputs at a checked-out revision: its import closure, all
 * shared files, the base commit and the runtime. A null digest marks a test that must always run.
 */
export function mobileTestInputs({ root = ROOT, revision = 'HEAD', baseSha, runtime }) {
  const tree = readTree(root, revision);
  const shared = sha256(
    JSON.stringify([INPUTS_VERSION, baseSha, runtime, sharedInputDigest(tree)]),
  );
  const visit = buildGraph(root, tree);
  const setup = setupFiles(root, tree).map(visit);
  const tests = listMobileTestFiles(root);
  const readers = new Set(resolveActiveDirectFileReaders(root, tests));
  const roots = tests.map(visit);
  // Path order gives every test the same hashing order without sorting each closure.
  const nodes = [...visit.nodes.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  const identities = Buffer.alloc(nodes.length * 32);
  nodes.forEach((node, index) => {
    node.index = index;
    node.identity = isAttributedSource(node.path);
    if (node.identity)
      createHash('sha256')
        .update(`${node.path}\0${tree.get(node.path)}`)
        .digest()
        .copy(identities, index * 32);
  });
  const digests = {};
  const alwaysRun = {};
  const fileReaders = [];
  for (const [position, test] of tests.entries()) {
    const seen = new Uint8Array(nodes.length);
    const pending = [roots[position], ...setup];
    const reasons = readers.has(test) ? ['direct-file-reader'] : [];
    while (pending.length) {
      const node = pending.pop();
      if (seen[node.index]) continue;
      seen[node.index] = 1;
      if (node.opaque) reasons.push(`${node.opaque}:${node.path}`);
      for (const edge of node.edges) if (!seen[edge.index]) pending.push(edge);
    }
    if (reasons.length) {
      alwaysRun[test] = reasons[0];
      if (reasons.some((reason) => /^(?:direct-file-reader|reads-files)/.test(reason)))
        fileReaders.push(test);
      continue;
    }
    const hash = createHash('sha256').update(`${shared}\0${test}\0`);
    for (let index = 0; index < nodes.length; index += 1)
      if (seen[index] && nodes[index].identity)
        hash.update(identities.subarray(index * 32, index * 32 + 32));
    digests[test] = hash.digest('hex');
  }
  return { digests: runtime ? digests : {}, alwaysRun, fileReaders, tests };
}
