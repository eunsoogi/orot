// Display-only source helpers (document exam date and page lines, citation
// labels, caveats) must never reach the model input path. Model-facing reads
// use `presentEvidenceSource`; see medicalDocumentSourcePresentation.sqlite.test.ts
// for the unchanged model presentation itself.

import {
  scanPossibleModuleImports,
  scanRuntimeModuleImports,
} from '../../../../test-support/displayOnlyModuleImports';

// The mobile tsconfig has no Node types; Jest runs this test in Node.
declare const require: (specifier: string) => unknown;
declare const __dirname: string;
export {};

const { existsSync, readdirSync, readFileSync, statSync } =
  require('node:fs') as {
    existsSync(path: string): boolean;
    readdirSync(path: string): string[];
    readFileSync(path: string, encoding: 'utf8'): string;
    statSync(path: string): { isDirectory(): boolean; isFile(): boolean };
  };
const { dirname, join, relative, resolve } = require('node:path') as {
  dirname(path: string): string;
  join(...paths: string[]): string;
  relative(from: string, to: string): string;
  resolve(...paths: string[]): string;
};

const mobileSrc = resolve(__dirname, '../../..');
const packages = resolve(mobileSrc, '../../../packages');

const DISPLAY_ONLY = [
  'aiFeatures/integration/medicalDocumentSourcePresentation.ts',
  'nextVisitQuestions/documentCitation.ts',
  'nextVisitQuestions/documentCaveat.ts',
].map(path => join(mobileSrc, path));

/** Builders of model input: source reads, overview checks and the conversation and feature tool bundles. */
const MOBILE_MODEL_ENTRIES = [
  'aiFeatures/integration/artifactSourceTool.ts',
  'aiFeatures/integration/coldObservationPolicy.ts',
  'aiFeatures/integration/evidenceSourcePresentation.ts',
  'aiFeatures/integration/featureServices.ts',
  'conversationTools/conversationToolBundle.ts',
].map(path => join(mobileSrc, path));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory())
      return name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx?$/u.test(name) && !/\.test\.tsx?$/u.test(name) ? [path] : [];
  });
}

const MODEL_ENTRIES = [
  ...MOBILE_MODEL_ENTRIES,
  ...sourceFiles(join(packages, 'rag/src')),
  ...sourceFiles(join(packages, 'agent-runtime/src')),
];

function resolveImport(from: string, specifier: string): string | undefined {
  const base = resolve(dirname(from), specifier);
  // ESM-style `.js` specifiers name the `.ts` source (QA E3).
  const source = base.replace(/\.js$/u, '');
  return [
    base,
    `${source}.ts`,
    `${source}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ].find(path => existsSync(path) && statSync(path).isFile());
}

const runtimeImports = (file: string) =>
  scanRuntimeModuleImports(readFileSync(file, 'utf8'), file);

const possibleImports = (file: string) =>
  scanPossibleModuleImports(readFileSync(file, 'utf8'), file);

/** Every local module reachable from the entries through relative imports, with one import chain from an entry. */
function reachable(entries: readonly string[], scan = runtimeImports) {
  const parents = new Map<string, string | null>(
    entries.map(entry => [entry, null]),
  );
  const computed = new Set<string>();
  const queue = [...entries];
  for (let index = 0; index < queue.length; index++) {
    const file = queue[index]!;
    const result = scan(file);
    if (result.computed) computed.add(file);
    for (const specifier of result.specifiers) {
      const target = resolveImport(file, specifier);
      if (!target || parents.has(target)) continue;
      parents.set(target, file);
      queue.push(target);
    }
  }
  const chain = (file: string) => {
    const path: string[] = [];
    for (let at: string | null = file; at; at = parents.get(at) ?? null)
      path.unshift(relative(mobileSrc, at));
    return path.join(' -> ');
  };
  const runtimeChain = (target: string) => {
    if (!parents.has(target)) return false;
    for (let child = target; ;) {
      const parent = parents.get(child);
      if (!parent) return true;
      if (
        !runtimeImports(parent).specifiers.some(
          specifier => resolveImport(parent, specifier) === child,
        )
      )
        return false;
      child = parent;
    }
  };
  return { files: parents, computed, chain, runtimeChain };
}

test('the import scan follows only links that load at run time', () => {
  const source = [
    "import type { A } from './typeOnly';",
    "import { type B } from './typeOnlyNamed';",
    "import { C } from './usedAsType';",
    "export type { D } from './reexportedType';",
    "type E = import('./typePosition').E;",
    "import { value } from './value';",
    "import './sideEffect';",
    "export { other } from './reexported';",
    "const lazy = () => import('./lazy');",
    'const template = require(`./template`);',
    "const esm = require(('./esm.js'));",
    'export const use = (c: C): E | undefined => (value(c), lazy, template, esm, undefined as never);',
  ].join('\n');
  expect(
    scanRuntimeModuleImports(source, 'fixture.ts').specifiers.sort(),
  ).toEqual(
    [
      './esm.js',
      './lazy',
      './reexported',
      './sideEffect',
      './template',
      './value',
    ].sort(),
  );
  // `.js` specifiers resolve to the TypeScript source.
  expect(
    resolveImport(
      join(mobileSrc, 'aiFeatures/integration/featureServices.ts'),
      './evidenceSourcePresentation.js',
    ),
  ).toBe(
    join(mobileSrc, 'aiFeatures/integration/evidenceSourcePresentation.ts'),
  );
});

test('a nonliteral runtime call is not silently treated as a missing link', () => {
  for (const code of [
    'const value = require(path);',
    'const value = import(path);',
    'const value = (require)(path);',
    'const value = require(`./${name}`);',
    'const value = import(`./${name}`);',
  ]) {
    expect(scanPossibleModuleImports(code, 'fixture.ts').computed).toBe(true);
    expect(scanRuntimeModuleImports(code, 'fixture.ts').computed).toBe(true);
  }
  const code =
    "type T = import('./typePosition').T; const example = 'import(path)';";
  expect(scanPossibleModuleImports(code, 'fixture.ts')).toEqual({
    computed: false,
    specifiers: [],
  });
});

test('type-only links in a real file are not followed', () => {
  // ConversationScreenProps.ts imports conversation display components such
  // as ConversationToolEventSources.tsx and ConversationMessage.tsx as types
  // only, so nothing it names loads at run time (QA F1, F3).
  const props = join(mobileSrc, 'ragConversation/ConversationScreenProps.ts');
  expect([...reachable([props]).files.keys()]).toEqual([props]);
});

test('the import scan finds a display helper from its own display screen', () => {
  // Guards the guard: a broken scan would make the next test pass vacuously.
  const entries = [
    join(mobileSrc, 'aiFeatures/integration/EvidenceSourceDetailScreen.tsx'),
    join(mobileSrc, 'nextVisitQuestions/EvidenceCaveats.tsx'),
    join(mobileSrc, 'nextVisitQuestions/CitationSourceButton.tsx'),
  ];
  const possible = reachable(entries, possibleImports);
  // Confirm the candidate chains by eliding types only on their parents.
  // If the first candidate is type-only, the full original walk remains authoritative.
  const missing = DISPLAY_ONLY.filter(helper => !possible.runtimeChain(helper));
  if (missing.length) {
    const { files } = reachable(entries);
    for (const helper of missing) expect(files.has(helper)).toBe(true);
  }
});

test('display-only source helpers are unreachable from the model input path', () => {
  expect(MODEL_ENTRIES.every(entry => existsSync(entry))).toBe(true);
  expect(MODEL_ENTRIES.length).toBeGreaterThan(MOBILE_MODEL_ENTRIES.length);
  const possible = reachable(MODEL_ENTRIES, possibleImports);
  // The syntax pass is a conservative superset; only a possible concern
  // triggers compiler elision, preserving implicit type-only imports exactly.
  const { files, computed, chain } =
    possible.computed.size ||
    DISPLAY_ONLY.some(helper => possible.files.has(helper))
      ? reachable(MODEL_ENTRIES)
      : possible;
  expect([...computed].map(chain)).toEqual([]);
  // Sanity: the walk follows the shared model presentation.
  expect(
    files.has(
      join(mobileSrc, 'aiFeatures/integration/evidenceSourcePresentation.ts'),
    ),
  ).toBe(true);
  expect(DISPLAY_ONLY.filter(helper => files.has(helper)).map(chain)).toEqual(
    [],
  );
});
