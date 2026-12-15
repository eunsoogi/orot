import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { detectDuplicates, productFormat, sourceBlocks } from '../duplication-detector.mjs';

const config = JSON.parse(readFileSync('.jscpd.json', 'utf8'));
const reason = '// Intentional duplicate: Keep the independent oracle.';
const start = '/* jscpd:ignore-start */';
const end = '/* jscpd:ignore-end */';
const statements = Array.from({ length: 8 }, (_, i) => `total[${i}] = compute(${i} + 1);`);
const block = statements.join('\n');
const ignored = [reason, start, block, end].join('\n');

function scan(contents, extension = 'ts') {
  const files = contents.map((content, index) => {
    const path = `file${index}.${extension}`;
    return { path, format: productFormat(path, config), content };
  });
  return detectDuplicates(files, config);
}

test('the product scan includes native sources, headers and both TypeScript grammars', async () => {
  assert.equal(config.minLines, 8);
  assert.equal(config.minTokens, 70);
  assert.equal(config.mode, 'mild');
  for (const ext of ['ts', 'tsx', 'swift', 'm', 'mm', 'h']) {
    const { duplicates } = await scan([block, block], ext);
    assert.equal(duplicates.length, 1, ext);
    assert.equal(duplicates[0].lines, 8);
  }
});

test('seven lines or 69 tokens do not meet the two independent thresholds', async () => {
  const seven = statements.slice(1).join('\n');
  const short = statements.slice(1).map((_, i) => `const a${i} = f(${i});`);
  // 7 * 8 + 13 non-whitespace tokens.
  const sixtyNine = [...short, 'const value = f(1, 2, 3) + 4'].join('\n');
  for (const text of [seven, sixtyNine])
    assert.equal((await scan([text, text])).duplicates.length, 0);
  assert.equal((await scan([sixtyNine + ';', sixtyNine + ';'])).duplicates[0].tokens, 70);
});

test('repeated token windows preserve both full ranges and cannot extend a short original', async () => {
  const line = 'rows.push(next(1 + 2));\n';
  const eight = line.repeat(8);
  const { duplicates } = await scan([eight, eight]);
  assert.equal(duplicates.length, 1);
  assert.deepEqual(duplicates[0].firstFile, { name: 'file1.ts', start: 1, end: 8 });
  assert.deepEqual(duplicates[0].secondFile, { name: 'file0.ts', start: 1, end: 8 });
  assert.equal((await scan([line.repeat(6), eight])).duplicates.length, 0);
});

test('one file can contain both copies, including the last token in the file', async () => {
  const { duplicates } = await scan([block + '\n' + block]);
  assert.equal(duplicates.length, 1);
  assert.deepEqual(duplicates[0].firstFile, { name: 'file0.ts', start: 9, end: 16 });
  assert.deepEqual(duplicates[0].secondFile, { name: 'file0.ts', start: 1, end: 8 });
});

test('a reason exempts just its block, retaining line numbers after the end marker', async () => {
  assert.equal((await scan([block, ignored])).duplicates.length, 0);
  const { duplicates } = await scan([block, ignored + '\n' + block]);
  assert.deepEqual(duplicates[0].firstFile, { name: 'file1.ts', start: 12, end: 19 });
  const split = [...statements.slice(0, 4), ignored, ...statements.slice(4)].join('\n');
  assert.equal((await scan([block, split])).duplicates.length, 0);
  assert.deepEqual(sourceBlocks('ok.swift', ignored.replaceAll('\n', '\r\n')).problems, []);
});

test('malformed, nested, unmatched, empty or unexplained ignore directives are invalid', () => {
  for (const source of [
    [start, 'f();', end],
    ['// Intentional duplicate:   ', start, 'f();', end],
    [reason, '', start, 'f();', end],
    [reason, start, reason, start, 'f();', end, end],
    [reason, start, 'f();'],
    [end],
    [reason, start, ' ', end],
    [reason, 'code(); ' + start, 'f();', end],
    ['// jscpd:ignore'],
    ['// jscpd:ignore-end extra'],
  ]) {
    assert.ok(sourceBlocks('bad.ts', source.join('\n')).problems.length, source.join('\n'));
  }
});

test('each exclusion documents its reason and stage three stays inactive', () => {
  assert.deepEqual(Object.keys(config.ignoreReasons).sort(), [...config.ignore].sort());
  for (const reason of Object.values(config.ignoreReasons)) assert.ok(reason.trim());
  for (const path of [
    'apps/mobile/src/feature/a.test.ts',
    'apps/mobile/src/feature/a.spec.tsx',
    'packages/agent/__tests__/test.ts',
    'apps/mobile/test-support/mock.ts',
    'apps/mobile/test-helpers/legacy.ts',
    'apps/mobile/src/feature/testSupport/mock.ts',
    'apps/mobile/src/feature/legacyTestSupport.tsx',
    'apps/mobile/src/feature/testFixtures/legacy.ts',
    'apps/mobile/src/feature/__fixtures__/values.ts',
    'apps/mobile/src/feature/fixture.ts',
    'packages/openai/Sources/ChatFixtureURLProtocol.swift',
    'apps/mobile/ios/OrotIntegrationTests/Example.m',
    'apps/mobile/ios/OrotTests/Example.swift',
    'apps/mobile/ios/OrotMobile/AppleFoundationModelsMock.swift',
    'apps/mobile/ios/OrotMobile/TestControl.m',
    'scripts/native-cache/markerlessCanonicalStartupCases.h',
    'apps/mobile/ios/OrotUITests/Test.swift',
    'packages/native/Tests/Example.swift',
    'apps/mobile/e2e/flows.ts',
    'vendor/Lib/A.swift',
    'apps/mobile/ios/Pods/Obj.m',
    'packages/api/__generated__/query.ts',
    'apps/mobile/src/feature/file.generated.ts',
    'artifacts/duplication/report.ts',
    'node_modules/a/index.ts',
  ])
    assert.equal(productFormat(path, config), undefined, path);
  assert.equal(productFormat('apps/mobile/src/testimonials/Latest.ts', config), 'typescript');
});
