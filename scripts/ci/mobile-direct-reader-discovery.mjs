import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Helper modules under apps/mobile that directly read repository or fixture files
 * from disk rather than importing them through Jest's module graph.
 */
export const DIRECT_FILE_READER_HELPERS = [
  'apps/mobile/src/encounterReview/testSupport/nativeStockPlanWire.ts',
  'apps/mobile/test-support/loadLocalEntryPoint.ts',
  'apps/mobile/test-support/maintainedSourceFiles.ts',
  'apps/mobile/test-support/opSqliteFileQueueFixture.ts',
  'apps/mobile/test-support/opSqliteWorkerFixture.ts',
];

const DIRECT_FS_READ_PATTERN =
  /\b(readFileSync|readFile|readdirSync|readdir|createReadStream|openSync|opendirSync|opendir|globSync|glob)\s*\(/;

const HELPER_BASENAME_PATTERN =
  /\b(maintainedSourceFiles|loadLocalEntryPoint|nativeStockPlanWire)\b/;

/** Support code can hide a direct reader from the tests that import it. */
const SUPPORT_MODULE_PATTERN =
  /^apps\/mobile\/(?:e2e\/|test-support\/|.*\/(?:testSupport|__tests__|__mocks__)\/).*\.[jt]sx?$/;

export function isMobileTestPath(relPath) {
  return (
    typeof relPath === 'string' &&
    relPath.startsWith('apps/mobile/') &&
    /\.(test|spec)\.[jt]sx?$/.test(relPath)
  );
}

function listMobileFiles(repoRoot) {
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/mobile'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  return [...new Set(out.split('\n'))]
    .filter((relPath) => relPath && existsSync(resolve(repoRoot, relPath)))
    .sort();
}

/** Enumerate all tracked and untracked mobile Jest test files in repo-relative POSIX form. */
export function listMobileTestFiles(repoRoot = DEFAULT_ROOT) {
  return listMobileFiles(repoRoot).filter(isMobileTestPath);
}

/**
 * Scan mobile test files to discover all direct filesystem readers and callers of
 * direct-reader helpers. Used both by shadow selection at runtime and by policy tests
 * to detect inventory drift.
 */
export function discoverDirectFileReaderTests(repoRoot = DEFAULT_ROOT, testFiles = null) {
  const files = testFiles ?? listMobileTestFiles(repoRoot);
  const discovered = [];
  for (const relPath of files) {
    const absPath = resolve(repoRoot, relPath);
    if (!existsSync(absPath)) continue;
    const source = readFileSync(absPath, 'utf8');
    const hasFsRead = DIRECT_FS_READ_PATTERN.test(source);
    const hasHelper = HELPER_BASENAME_PATTERN.test(source);
    if (hasFsRead || hasHelper) {
      const kind = hasFsRead && hasHelper ? 'fs-read+helper' : hasFsRead ? 'fs-read' : 'helper';
      discovered.push({ path: relPath, kind });
    }
  }
  return discovered.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Find tests that reach a direct-reader helper through other support modules. Files loaded that way
 * run outside Jest's module graph, so the line map has no record of them for these tests.
 */
export function discoverIndirectFileReaderTests(repoRoot = DEFAULT_ROOT, testFiles = null) {
  const read = (relPath) => readFileSync(resolve(repoRoot, relPath), 'utf8');
  const literals = (relPath) =>
    [...read(relPath).matchAll(/['"`]\.{1,2}\/[^'"`\n]*?([^/'"`\n]+)['"`]/g)].map((match) =>
      match[1].replace(/\.[jt]sx?$/, ''),
    );
  const names = (relPath) => relPath.replace(/^.*\//, '').replace(/\.[jt]sx?$/, '');
  const support = listMobileFiles(repoRoot)
    .filter((relPath) => SUPPORT_MODULE_PATTERN.test(relPath) && !isMobileTestPath(relPath))
    .map((relPath) => ({
      name: names(relPath),
      references: literals(relPath),
      reads: HELPER_BASENAME_PATTERN.test(read(relPath)),
    }));
  const readers = new Set(support.filter((module) => module.reads).map((module) => module.name));
  // Comparing names instead of resolved paths can only add tests, never leave one out.
  for (let size = -1; size !== readers.size;) {
    size = readers.size;
    for (const module of support) {
      if (module.references.some((name) => readers.has(name))) readers.add(module.name);
    }
  }
  return (testFiles ?? listMobileTestFiles(repoRoot)).filter(
    (relPath) =>
      existsSync(resolve(repoRoot, relPath)) && literals(relPath).some((name) => readers.has(name)),
  );
}

/**
 * Return every test that reads files directly or through helpers. This scans the checked-out tree;
 * the reviewed inventory is only a policy check and cannot change a selection.
 */
export function resolveActiveDirectFileReaders(repoRoot = DEFAULT_ROOT, testFiles = null) {
  const tests = testFiles ?? listMobileTestFiles(repoRoot);
  const direct = discoverDirectFileReaderTests(repoRoot, tests).map((entry) => entry.path);
  return [...new Set([...direct, ...discoverIndirectFileReaderTests(repoRoot, tests)])].sort();
}
