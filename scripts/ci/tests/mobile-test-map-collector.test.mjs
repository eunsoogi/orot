import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MOBILE_TEST_MAP_SCHEMA_VERSION,
  buildMobileTestMap,
  resolveCurrentToolchainVersions,
} from '../mobile-test-map-collector.mjs';

const require = createRequire(import.meta.url);
const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const support = require(join(repoRoot, 'scripts/jest/test-map-support.cjs'));
const envMod = require(join(repoRoot, 'scripts/jest/test-map-environment.cjs'));
const transformer = require(join(repoRoot, 'scripts/jest/fast-transformer.cjs'));

test('buildCompiledToOriginalLineMap decodes VLQ mappings and falls back safely', () => {
  const code = 'const a = 1;\nconst b = 2;\nconst c = 3;\n';
  // Line 1 -> orig line 1 (AAAA), Line 2 -> orig line 4 (AAG, delta +3), Line 3 -> orig line 5 (AAC, delta +1).
  const table = support.buildCompiledToOriginalLineMap({ mappings: 'AAAA;AAGA;AACA' }, code);
  assert.deepEqual(table.origLines.slice(0, 3), [1, 4, 5]);

  const fallback = support.buildCompiledToOriginalLineMap(null, code);
  assert.deepEqual(fallback.origLines.slice(0, 3), [1, 2, 3]);
});

test('extractExecutedLineRanges subtracts unexecuted zero-count blocks before mapping lines', () => {
  const code = [
    'function f(x) {',
    '  if (x) {',
    '    return 1;',
    '  } else {',
    '    const unused = 2;',
    '    return unused;',
    '  }',
    '}',
    '',
  ].join('\n');
  const lineStarts = support.computeLineStarts(code);
  const origLines = lineStarts.map((_, idx) => idx + 1);
  // V8 reports zero-count blocks spanning the unexecuted else body (lines 4..7).
  const elseStart = code.indexOf('else {');
  const elseEnd = code.indexOf('  }\n}') + 3;

  const ranges = envMod.extractExecutedLineRanges(
    [
      {
        functionName: 'f',
        ranges: [
          { startOffset: 0, endOffset: code.length, count: 1 },
          { startOffset: elseStart, endOffset: elseEnd, count: 0 },
        ],
      },
    ],
    { lineStarts, origLines },
  );
  // Lines 5 and 6 inside the unexecuted else branch must not appear as executed.
  assert.equal(
    ranges.some(([s, e]) => s <= 5 && e >= 5),
    false,
  );
  assert.equal(
    ranges.some(([s, e]) => s <= 6 && e >= 6),
    false,
  );
  // Executed lines 1..3 must remain covered.
  assert.equal(
    ranges.some(([s, e]) => s <= 3 && e >= 3),
    true,
  );
});

test('fast-transformer injects i18n Proxy wrapper only when OROT_MOBILE_TEST_MAP_DIR is set', () => {
  const mobileRoot = join(repoRoot, 'apps/mobile');
  const koFile = join(mobileRoot, 'src/i18n/ko.ts');
  const jestOptions = { config: { rootDir: mobileRoot, cwd: mobileRoot }, configString: '{}' };
  const sampleKo = "export const ko = { 'a.b': 'hello' } as const;\n";

  const prev = process.env.OROT_MOBILE_TEST_MAP_DIR;
  delete process.env.OROT_MOBILE_TEST_MAP_DIR;
  try {
    const normal = transformer.process(sampleKo, koFile, jestOptions);
    assert.doesNotMatch(normal.code, /__OROT_TRACK_I18N_KEY__/);

    const tempDir = mkdtempSync(join(tmpdir(), 'orot-map-transform-'));
    try {
      process.env.OROT_MOBILE_TEST_MAP_DIR = tempDir;
      const collected = transformer.process(sampleKo, koFile, jestOptions);
      assert.match(collected.code, /__OROT_TRACK_I18N_KEY__/);
      assert.match(collected.code, /__OROT_TRACK_I18N_DYNAMIC__/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  } finally {
    if (prev === undefined) delete process.env.OROT_MOBILE_TEST_MAP_DIR;
    else process.env.OROT_MOBILE_TEST_MAP_DIR = prev;
  }
});

test('buildMobileTestMap merges shard NDJSON files and binds revision and toolchain versions', () => {
  const dirA = mkdtempSync(join(tmpdir(), 'orot-shard-a-'));
  const dirB = mkdtempSync(join(tmpdir(), 'orot-shard-b-'));
  try {
    writeFileSync(
      join(dirA, 'worker-1.ndjson'),
      `${JSON.stringify({
        testFile: 'apps/mobile/src/a.test.ts',
        files: {
          'apps/mobile/src/foo.ts': [
            [1, 5],
            [10, 12],
          ],
        },
        translationKeys: ['k.one'],
        dynamicTranslationAccess: false,
      })}\n`,
    );
    writeFileSync(
      join(dirB, 'worker-2.ndjson'),
      `${JSON.stringify({
        testFile: 'apps/mobile/src/b.test.ts',
        files: { 'apps/mobile/src/foo.ts': [[20, 30]] },
        translationKeys: ['k.two'],
        dynamicTranslationAccess: true,
      })}\n`,
    );
    const sha = 'a'.repeat(40);
    const versions = resolveCurrentToolchainVersions(repoRoot);
    const map = buildMobileTestMap({ inputDirs: [dirA, dirB], commitSha: sha, versions });
    assert.equal(map.schemaVersion, MOBILE_TEST_MAP_SCHEMA_VERSION);
    assert.equal(map.commitSha, sha);
    assert.equal(map.testCount, 2);
    assert.deepEqual(map.versions, versions);
    assert.deepEqual(map.tests['apps/mobile/src/a.test.ts'].translationKeys, ['k.one']);
    assert.equal(map.tests['apps/mobile/src/b.test.ts'].dynamicTranslationAccess, true);
  } finally {
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
});
