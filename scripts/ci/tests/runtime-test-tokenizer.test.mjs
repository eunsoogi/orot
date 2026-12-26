import assert from 'node:assert/strict';
import test from 'node:test';
import { scanModuleSpecifiers } from '../runtime-test-import-syntax.mjs';
import { scanRegion } from '../runtime-test-tokenizer.mjs';
import { analyzeRuntimeTestImports } from '../runtime-test-imports.mjs';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { withWorkspace, write } from './support/runtime-test-import-workspace.mjs';

const candidate = 'apps/mobile/src/__tests__/fixture.test.ts';
const importer = 'apps/mobile/src/Consumer.ts';
const actualImport = "import './__tests__/fixture.test';";

for (const expression of [
  '(s) => /a"b/.test(s)',
  '(s) => ok && /a"b/.test(s)',
  'x != /a"b/',
  'x !== /a"b/',
  'x == /a"b/',
  'x === /a"b/',
  'x ?? /a"b/',
  'x || /a"b/',
  'x & /a"b/',
  'x ^ /a"b/',
  'x + /a"b/',
  'x - /a"b/',
  'x * /a"b/',
  'x % /a"b/',
  'x ** /a"b/',
  'x <= /a"b/',
  'x >= /a"b/',
  'x << /a"b/',
  'x / /a"b/',
  'x += /a"b/',
  'x &&= /a"b/',
  'x ||= /a"b/',
  'x ??= /a"b/',
  '~ /a"b/',
  'typeof /a"b/',
  'void /a"b/',
  'delete /a"b/',
  'x instanceof /a"b/',
  'x in /a"b/',
]) {
  test(`regex operand is not mistaken for division: ${expression}`, () => {
    const source = `const f = ${expression};\n${actualImport}`;
    assert.equal(scanRegion(source).tokens.filter((token) => token.type === 'regex').length, 1);
    assert.deepEqual(scanModuleSpecifiers(source), {
      specifiers: ['./__tests__/fixture.test'],
      unknownReason: null,
    });
  });
}

test('regex operands and their imports keep the runtime candidate selected', () => {
  withWorkspace((root) => {
    write(root, candidate, 'export const value = true;');
    write(
      root,
      importer,
      'const f = (s) => /a"b/.test(s);\nconst g = (s) => ok && /a"b/.test(s);\n' + actualImport,
    );
    const result = analyzeRuntimeTestImports([candidate], { root });
    assert.equal(result.status, 'referenced');
    assert.deepEqual(result.referencingImporters, [importer]);
  });
});

test('regex body cannot introduce a phantom loader', () => {
  const source = 'const f = () => /require(foo)/;\nconst g = ok && /import(bar)/;\n' + actualImport;
  assert.deepEqual(scanModuleSpecifiers(source), {
    specifiers: ['./__tests__/fixture.test'],
    unknownReason: null,
  });
});

for (const operand of [
  'value',
  'values[0]',
  '10',
  'value++',
  'value--',
  'obj.return',
  '"="',
  'fn<T>',
  'fn<Id<T>>',
  'fn<Id<Id<T>>>',
  '(value)',
  'obj.if(x)',
]) {
  test(`division is not mistaken for regex after ${operand}`, () => {
    const source = `const ratio = ${operand} / 2; const text = "later";\n${actualImport}`;
    assert.equal(scanRegion(source).tokens.filter((token) => token.type === 'regex').length, 0);
    assert.deepEqual(scanModuleSpecifiers(source), {
      specifiers: ['./__tests__/fixture.test'],
      unknownReason: null,
    });
  });
}

test('a genuinely malformed regular expression still fails closed', () => {
  withWorkspace((root) => {
    write(root, candidate, 'export const value = true;');
    write(root, importer, 'const f = () => /unclosed\n' + actualImport);
    const result = analyzeRuntimeTestImports([candidate], { root });
    assert.equal(result.status, 'unknown');
    assert.equal(result.reason, 'source-read-or-parse-failed');
  });
});

for (const statement of [
  'if (condition(foo())) /a"b/.test(s);',
  'while (condition) /a"b/.test(s);',
  'for (; condition;) /a"b/.test(s);',
  'if (condition) doWork(); else /a"b/.test(s);',
  'do /a"b/.test(s); while (condition);',
  'const xs = [.../a"b/];',
]) {
  test(`regex statement or operand: ${statement}`, () => {
    const source = `${statement}\n${actualImport}`;
    assert.equal(scanRegion(source).tokens.filter((token) => token.type === 'regex').length, 1);
    assert.deepEqual(scanModuleSpecifiers(source), {
      specifiers: ['./__tests__/fixture.test'],
      unknownReason: null,
    });
  });
}

test('closing JSX element and fragment tokens stay distinct from regex literals', () => {
  const source =
    'const component = <><View><UI.Label>{/a"b/.test(s)}</UI.Label></View></>;\n' + actualImport;
  assert.equal(scanRegion(source).tokens.filter((token) => token.type === 'regex').length, 1);
  assert.deepEqual(scanModuleSpecifiers(source), {
    specifiers: ['./__tests__/fixture.test'],
    unknownReason: null,
  });
});

for (const expression of ['/', '/escaped\\/', '/[abc/']) {
  test(`incomplete regex delimiter fails closed: ${expression}`, () => {
    withWorkspace((root) => {
      write(root, candidate, 'export const value = true;');
      write(root, importer, `const f = ${expression}`);
      const result = analyzeRuntimeTestImports([candidate], { root });
      assert.equal(result.status, 'unknown');
      assert.equal(result.reason, 'source-read-or-parse-failed');
    });
  });
}

test('malformed regex still selects the actual Mac, quality and unit checks', () => {
  withWorkspace((root) => {
    write(root, candidate, 'export const value = true;');
    write(root, importer, 'const f = () => /unclosed');
    const selection = selectChecksForPaths([candidate], null, { runtimeRoot: root });
    assert.equal(selection.runtime_test_import_analysis.status, 'unknown');
    assert.equal(selection.runtime_test_import_analysis.reason, 'source-read-or-parse-failed');
    assert.equal(selection.quality_inventory, true);
    assert.equal(selection.source_loc, true);
    assert.equal(selection.typecheck, true);
    assert.equal(selection.unit_tests, true);
    assert.equal(selection.ios_build, true);
    assert.equal(selection.ios_tests, true);
  });
});

for (const operand of [
  'value as Id<number>',
  'value as Id<Id<number>>',
  'value as Id<Id<Id<number>>>',
  '<View/>',
]) {
  test(`division after ambiguous closing angle preserves real require: ${operand}`, () => {
    const source = `type Id<T> = T; const ratio = ${operand} / require('./__tests__/fixture.test') / 2;`;
    assert.equal(scanRegion(source).tokens.filter((token) => token.type === 'regex').length, 0);
    assert.deepEqual(scanModuleSpecifiers(source), {
      specifiers: ['./__tests__/fixture.test'],
      unknownReason: null,
    });
  });
}

test('slash in JSX text does not swallow a loader in the embedded expression', () => {
  const source = "const element = <View>/ {require('./__tests__/fixture.test')} /</View>;";
  assert.deepEqual(scanModuleSpecifiers(source), {
    specifiers: ['./__tests__/fixture.test'],
    unknownReason: null,
  });
});

for (const source of [
  'const element = <View>&& / {require("fixture")} /</View>;',
  'const element = <View>= && / {require("fixture")} /</View>;',
  'const element = <한글> && / {require("fixture")} /</한글>;',
  'const element = <Ω.한글> && / {require("fixture")} /</Ω.한글>;',
  'const element = < View> && / {require("fixture")} /</ View>;',
  'const element = <A . B> && / {require("fixture")} /</A. B>;',
  'const element = <svg : path> && / {require("fixture")} /</svg : path>;',
  'const element = < /* tag */ View> && / {require("fixture")} /</View /* tag */>;',
  'const element = < /* tag */ > && / {require("fixture")} /</ /* tag */ >;',
  'const element = <my-widget> && / {require("fixture")} /</my-widget>;',
  'const element = <View>+ / {require("fixture")} /</View>;',
  'const element = <View>/ / {require("fixture")} /</View>;',
  'const element = <View><Child /> && / {require("fixture")} /</View>;',
  'const element = <><View>{value}</View> && / {require("fixture")} /</>;',
  'const element = <View<Id<number>>>&& / {require("fixture")} /</View>;',
  'const element = <View>&& / {require("./__tests__/fixture.test")} /</View>;',
]) {
  test(`ambiguous JSX child text keeps required checks: ${source}`, () => {
    withWorkspace((root) => {
      write(root, candidate, 'export const value = true;');
      write(
        root,
        'apps/mobile/tsconfig.json',
        JSON.stringify({
          compilerOptions: { baseUrl: '.', paths: { fixture: ['src/__tests__/fixture.test.ts'] } },
        }),
      );
      write(root, importer, source);
      const selection = selectChecksForPaths([candidate], null, { runtimeRoot: root });
      assert.notEqual(selection.runtime_test_import_analysis.status, 'unreferenced');
      assert.equal(selection.ios_build, true);
      assert.equal(selection.ios_tests, true);
      assert.equal(selection.unit_tests, true);
    });
  });
}

for (const source of [
  'const f = ok && /a{2}/;',
  'const f = ok && /a\\{b/;',
  'const f = ok && /[{]/;',
  'const element = <View>{ok && /a{2}/.test(value)}</View>;',
  'const element = <View>{ok && /a\\{b/.test(value)}</View>;',
  'const element = <View>{ok && /[{]/.test(value)}</View>;',
  'const element = <View><Child /></View>; const f = ok && /a{2}/;',
]) {
  test(`ordinary regex remains a regex: ${source}`, () => {
    const fullSource = `${source}\n${actualImport}`;
    assert.equal(scanRegion(fullSource).tokens.filter((token) => token.type === 'regex').length, 1);
    assert.deepEqual(scanModuleSpecifiers(fullSource), {
      specifiers: ['./__tests__/fixture.test'],
      unknownReason: null,
    });
  });
}
