import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { detectDuplicates, sourceFormat, sourceBlocks } from '../duplication-detector.mjs';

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
    return { path, format: sourceFormat(path, config), content };
  });
  return detectDuplicates(files, config);
}

test('the product scan includes native sources, headers and both TypeScript grammars', () => {
  assert.equal(config.minLines, 8);
  assert.equal(config.minTokens, 70);
  assert.equal(config.mode, 'mild');
  for (const ext of ['ts', 'tsx', 'swift', 'm', 'mm', 'h']) {
    const { duplicates } = scan([block, block], ext);
    assert.equal(duplicates.length, 1, ext);
    assert.equal(duplicates[0].lines, 8);
  }
});

test('seven lines or 69 tokens do not meet the two independent thresholds', () => {
  const seven = statements.slice(1).join('\n');
  const short = statements.slice(1).map((_, i) => `const a${i} = f(${i});`);
  // 7 * 8 + 13 non-whitespace tokens.
  const sixtyNine = [...short, 'const value = f(1, 2, 3) + 4'].join('\n');
  for (const text of [seven, sixtyNine]) assert.equal(scan([text, text]).duplicates.length, 0);
  assert.equal(scan([sixtyNine + ';', sixtyNine + ';']).duplicates[0].tokens, 70);
});

test('repeated token windows preserve both full ranges and cannot extend a short original', () => {
  const line = 'rows.push(next(1 + 2));\n';
  const eight = line.repeat(8);
  const { duplicates } = scan([eight, eight]);
  assert.equal(duplicates.length, 1);
  assert.deepEqual(duplicates[0].firstFile, { name: 'file1.ts', start: 1, end: 8 });
  assert.deepEqual(duplicates[0].secondFile, { name: 'file0.ts', start: 1, end: 8 });
  assert.equal(scan([line.repeat(6), eight]).duplicates.length, 0);
});

test('one file can contain both copies, including the last token in the file', () => {
  const { duplicates } = scan([block + '\n' + block]);
  assert.equal(duplicates.length, 1);
  assert.deepEqual(duplicates[0].firstFile, { name: 'file0.ts', start: 9, end: 16 });
  assert.deepEqual(duplicates[0].secondFile, { name: 'file0.ts', start: 1, end: 8 });
});

test('a reason exempts just its block, retaining line numbers after the end marker', () => {
  assert.equal(scan([block, ignored]).duplicates.length, 0);
  const { duplicates } = scan([block, ignored + '\n' + block]);
  assert.deepEqual(duplicates[0].firstFile, { name: 'file1.ts', start: 12, end: 19 });
  const split = [...statements.slice(0, 4), ignored, ...statements.slice(4)].join('\n');
  assert.equal(scan([block, split]).duplicates.length, 0);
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

test('support paths, test names and retired helper paths cannot suppress a scan', () => {
  assert.equal(config.testMinLines, 30);
  for (const path of [
    'apps/mobile/src/feature/a.test.ts',
    'apps/mobile/src/feature/a.spec.tsx',
    'packages/agent/__tests__/test.ts',
    'packages/agent/__tests__/fixtures.ts',
    'apps/mobile/test-support/mock.ts',
    'apps/mobile/test-support/mock.js',
    'apps/mobile/test-helpers/legacy.ts',
    'apps/mobile/src/feature/testSupport/mock.ts',
    'apps/mobile/src/feature/testSupport/draftFixture.tsx',
    'apps/mobile/src/feature/legacyTestSupport.tsx',
    'apps/mobile/src/feature/testFixtures/legacy.ts',
    'apps/mobile/src/feature/__fixtures__/values.ts',
    'apps/mobile/src/feature/testing/legacy.ts',
  ])
    assert.ok(sourceFormat(path, config), path);
});

test('each exclusion documents its reason and still applies in the intended roots', () => {
  assert.deepEqual(
    Object.keys(config.ignoreReasons).sort(),
    [...config.ignore, ...config.productIgnore].sort(),
  );
  for (const reason of Object.values(config.ignoreReasons)) assert.ok(reason.trim());
  for (const path of [
    'apps/mobile/__tests__/integration.test.ts',
    'apps/mobile/src/feature/runtime.js',
    'packages/domain/__tests__/old.test.js',
    'apps/mobile/test-support/__generated__/mock.ts',
    'apps/mobile/src/a/testSupport/vendor/mock.ts',
    'packages/domain/__tests__/mock.generated.ts',
    'apps/mobile/ios/OrotTestSupport/Base.swift',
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
    assert.equal(sourceFormat(path, config), undefined, path);
  assert.equal(sourceFormat('apps/mobile/src/testimonials/Latest.ts', config), 'typescript');
});

const product = 'packages/data/src/value.ts';
const helper = 'apps/mobile/src/a/b/testSupport/mock.test.tsx';
const testBody = 'apps/mobile/src/view.test.ts';
const packageTest = 'packages/domain/__tests__/value.ts';
const shared = 'apps/mobile/test-support/example.js';

function scanPaths(paths, content) {
  return detectDuplicates(
    paths.map((path) => ({ path, format: sourceFormat(path, config), content })),
    config,
  );
}

test('repetitive statements count once when both ranges fit inside one longer copy', () => {
  const repeated = 'rows.push(next(1 + 2));\n'.repeat(32);
  const { duplicates } = scanPaths([testBody, packageTest], repeated);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].lines, 32);
});

test('either support path takes priority in either file order, including inside a test', () => {
  for (const support of [helper, shared]) {
    for (const other of [product, testBody, packageTest, support === shared ? helper : shared]) {
      for (const paths of [
        [support, other],
        [other, support],
      ]) {
        const { duplicates } = scanPaths(paths, block);
        assert.equal(duplicates.length, 1, paths.join(' '));
        assert.equal(duplicates[0].minLines, 8);
        assert.equal(scanPaths(paths, statements.slice(1).join('\n')).duplicates.length, 0);
      }
    }
  }
});

test('both test/test and product/test require 30 lines and 70 tokens in either order', () => {
  // 30 two-token statements and five additions. Reflowing one line keeps all 70 tokens.
  const body = Array.from({ length: 30 }, (_, i) => `a${i}${i < 5 ? ' + 1' : ''};`).join('\n');
  for (const other of [product, packageTest]) {
    for (const paths of [
      [other, testBody],
      [testBody, other],
    ]) {
      const { duplicates } = scanPaths(paths, body);
      assert.equal(duplicates.length, 1);
      assert.equal(duplicates[0].minLines, 30);
      assert.equal(duplicates[0].tokens, 70);
      for (const short of [body.replace('\n', ' '), body.slice(0, -1)]) {
        assert.equal(scanPaths(paths, short).duplicates.length, 0);
        const files = paths.map((path, i) => ({
          path,
          format: sourceFormat(path, config),
          content: i ? body : short,
        }));
        assert.equal(detectDuplicates(files, config).duplicates.length, 0);
      }
    }
  }
});

test('a shorter test match cannot hide a product copy or a support copy in a third source', () => {
  for (const third of ['apps/mobile/src/view.tsx', helper]) {
    const paths = [testBody, product, third];
    for (const order of [paths, paths.toReversed(), [product, third, testBody]]) {
      const { duplicates } = scanPaths(order, block);
      const pairs = duplicates.map(({ firstFile, secondFile }) =>
        [firstFile.name, secondFile.name].sort(),
      );
      const expected = [[product, third].sort()];
      if (third === helper) expected.push([testBody, third].sort());
      assert.deepEqual(pairs.sort(), expected.sort());
    }
  }
});

test('a reason can protect a frozen helper without exempting the rest of that file', () => {
  const files = [product, helper].map((path, i) => ({
    path,
    format: sourceFormat(path, config),
    content: i ? ignored : block,
  }));
  const before = detectDuplicates(files, config);
  assert.deepEqual(before.problems, []);
  assert.deepEqual(before.duplicates, []);
  assert.deepEqual(before.statistics.sourcesByKind, { product: 1, support: 1, test: 0 });
  files[1].content += '\n' + block;
  const after = detectDuplicates(files, config);
  assert.equal(after.duplicates.length, 1);
  assert.deepEqual(after.duplicates[0].firstFile, { name: helper, start: 12, end: 19 });
});
