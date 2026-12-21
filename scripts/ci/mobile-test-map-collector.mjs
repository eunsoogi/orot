import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const MOBILE_TEST_MAP_SCHEMA_VERSION = 1;

/**
 * Resolve the current runtime, Jest, transformer, and collector version fingerprint.
 * Any mismatch invalidates a cached map so shadow selection fails closed to the full suite.
 */
export function resolveCurrentToolchainVersions(repoRoot = REPO_ROOT) {
  const transformer = require(resolve(repoRoot, 'scripts/jest/fast-transformer.cjs'));
  const support = require(resolve(repoRoot, 'scripts/jest/test-map-support.cjs'));
  const mobilePkg = JSON.parse(readFileSync(resolve(repoRoot, 'apps/mobile/package.json'), 'utf8'));
  return {
    node: process.versions.node,
    jest: String(mobilePkg.devDependencies?.jest ?? 'unknown'),
    transform: String(transformer.TRANSFORMER_VERSION ?? 'unknown'),
    collector: String(support.COLLECTOR_VERSION ?? '1'),
  };
}

function mergeLineRanges(ranges) {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1] + 1) {
      if (curr[1] > prev[1]) prev[1] = curr[1];
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function collectNdjsonFiles(inputDirs) {
  const files = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'linemaps') walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.ndjson')) {
        files.push(full);
      }
    }
  };
  for (const dir of inputDirs) walk(dir);
  return files.sort();
}

/**
 * Merge worker NDJSON records produced across one or more mobile Jest shards into
 * a single version-bound per-test map. Records contain only relative file paths,
 * line ranges, and translation keys (no stdout, errors, or fixture values).
 */
export function buildMobileTestMap({
  inputDirs,
  commitSha,
  branch = 'main',
  createdAt = new Date().toISOString(),
  versions = resolveCurrentToolchainVersions(),
}) {
  if (typeof commitSha !== 'string' || !/^[0-9a-f]{40,64}$/i.test(commitSha)) {
    throw new Error('commitSha must be a full Git commit SHA');
  }
  const ndjsonFiles = collectNdjsonFiles(inputDirs);
  const tests = Object.create(null);

  for (const file of ndjsonFiles) {
    const content = readFileSync(file, 'utf8');
    for (const rawLine of content.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const entry = JSON.parse(trimmed);
      if (!entry || typeof entry.testFile !== 'string') continue;
      const existing = tests[entry.testFile] ?? {
        files: Object.create(null),
        translationKeys: new Set(),
        dynamicTranslationAccess: false,
      };
      if (entry.files && typeof entry.files === 'object') {
        for (const [srcPath, ranges] of Object.entries(entry.files)) {
          if (!Array.isArray(ranges) || ranges.length === 0) continue;
          const prev = existing.files[srcPath] ?? [];
          existing.files[srcPath] = mergeLineRanges(prev.concat(ranges));
        }
      }
      if (Array.isArray(entry.translationKeys)) {
        for (const key of entry.translationKeys) {
          if (typeof key === 'string') existing.translationKeys.add(key);
        }
      }
      if (entry.dynamicTranslationAccess === true) {
        existing.dynamicTranslationAccess = true;
      }
      tests[entry.testFile] = existing;
    }
  }

  const normalizedTests = Object.create(null);
  for (const testFile of Object.keys(tests).sort()) {
    const record = tests[testFile];
    const sortedFiles = Object.create(null);
    for (const srcPath of Object.keys(record.files).sort()) {
      sortedFiles[srcPath] = record.files[srcPath];
    }
    normalizedTests[testFile] = {
      files: sortedFiles,
      translationKeys: [...record.translationKeys].sort(),
      dynamicTranslationAccess: record.dynamicTranslationAccess,
    };
  }

  return {
    schemaVersion: MOBILE_TEST_MAP_SCHEMA_VERSION,
    commitSha,
    branch,
    createdAt,
    versions,
    testCount: Object.keys(normalizedTests).length,
    tests: normalizedTests,
  };
}

function parseCliArgs(argv) {
  const inputDirs = [];
  let output = '';
  let commitSha = process.env.GITHUB_SHA ?? '';
  let branch = 'main';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input-dir' && argv[i + 1]) inputDirs.push(resolve(argv[++i]));
    else if (arg === '--output' && argv[i + 1]) output = resolve(argv[++i]);
    else if (arg === '--sha' && argv[i + 1]) commitSha = argv[++i];
    else if (arg === '--branch' && argv[i + 1]) branch = argv[++i];
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (inputDirs.length === 0 || !output) {
    throw new Error(
      'Usage: node scripts/ci/mobile-test-map-collector.mjs --input-dir <dir> [--input-dir <dir>...] --output <file> --sha <sha>',
    );
  }
  return { inputDirs, output, commitSha, branch };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { inputDirs, output, commitSha, branch } = parseCliArgs(process.argv.slice(2));
  const map = buildMobileTestMap({ inputDirs, commitSha, branch });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(map)}\n`, 'utf8');
  console.log(
    `Built mobile test map: tests=${map.testCount} sha=${map.commitSha.slice(0, 12)} transform=${map.versions.transform}`,
  );
}
