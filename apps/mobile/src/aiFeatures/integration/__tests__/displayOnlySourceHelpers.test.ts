// Display-only source helpers (document exam date and page lines, citation
// labels, caveats) must never reach the model input path. Model-facing reads
// use `presentEvidenceSource`; see medicalDocumentSourcePresentation.sqlite.test.ts
// for the unchanged model presentation itself.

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
  return [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ].find(path => existsSync(path) && statSync(path).isFile());
}

const IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"](\.{1,2}\/[^'"]+)['"]/gmu;

/** Every local module reachable from the entries through relative imports, with one import chain from an entry. */
function reachable(entries: readonly string[]) {
  const parents = new Map<string, string | null>(
    entries.map(entry => [entry, null]),
  );
  const queue = [...entries];
  while (queue.length) {
    const file = queue.shift()!;
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const target = resolveImport(file, specifier!);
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
  return { files: parents, chain };
}

test('the import scan finds a display helper from its own display screen', () => {
  // Guards the guard: a broken scan would make the next test pass vacuously.
  const { files } = reachable([
    join(mobileSrc, 'aiFeatures/integration/EvidenceSourceDetailScreen.tsx'),
    join(mobileSrc, 'nextVisitQuestions/EvidenceCaveats.tsx'),
    join(mobileSrc, 'nextVisitQuestions/CitationSourceButton.tsx'),
  ]);
  for (const helper of DISPLAY_ONLY) expect(files.has(helper)).toBe(true);
});

test('display-only source helpers are unreachable from the model input path', () => {
  expect(MODEL_ENTRIES.every(entry => existsSync(entry))).toBe(true);
  expect(MODEL_ENTRIES.length).toBeGreaterThan(MOBILE_MODEL_ENTRIES.length);
  const { files, chain } = reachable(MODEL_ENTRIES);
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
