import assert from 'node:assert/strict';
import test from 'node:test';
import { scanModuleSpecifiers } from '../runtime-test-import-syntax.mjs';
import { scanRegion } from '../runtime-test-tokenizer.mjs';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { withWorkspace, write } from './support/runtime-test-import-workspace.mjs';

const candidate = 'apps/mobile/src/__tests__/fixture.test.ts';

/** Use the actual selector and a real workspace alias, not a tokenizer-only assertion. */
function checkSelection(source, { jsx = false, known = true, unknownOnly = false } = {}) {
  withWorkspace((root) => {
    const importer = 'apps/mobile/src/Consumer.' + (jsx ? 'tsx' : 'ts');
    write(root, candidate, 'export const value = true;');
    write(
      root,
      'apps/mobile/tsconfig.json',
      JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { fixture: ['src/__tests__/fixture.test.ts'] } },
      }),
    );
    write(root, importer, source);
    const selected = selectChecksForPaths([candidate], null, { runtimeRoot: root });
    if (known) {
      assert.equal(selected.runtime_test_import_analysis.status, 'referenced');
      assert.deepEqual(selected.runtime_test_import_analysis.referencingImporters, [importer]);
    } else if (unknownOnly) assert.equal(selected.runtime_test_import_analysis.status, 'unknown');
    else assert.notEqual(selected.runtime_test_import_analysis.status, 'unreferenced');
    for (const lane of [
      'quality_inventory',
      'source_loc',
      'typecheck',
      'unit_tests',
      'ios_build',
      'ios_tests',
    ])
      assert.equal(selected[lane], true, lane);
  });
}

for (const operand of [
  'value!',
  'values[0]!',
  '(value)!',
  'fn()!',
  '"text"!',
  '10!',
  'value!!',
  'obj.return!',
  'obj.value!',
  'value?.field!',
  '`text`!',
  '`last ${value}`!',
  '/abc/!',
  'value! /* comment */',
  'value!\n',
  'value',
  '한글!',
  '𐐀!',
  'obj.한글!',
  '`last ${{ value }}`!',
]) {
  test(`division after an expression ending preserves the real alias: ${operand}`, () => {
    const source = `const ratio = ${operand} / require("fixture") / 2;`;
    checkSelection(source);
    assert.deepEqual(scanModuleSpecifiers(source), {
      specifiers: ['fixture'],
      unknownReason: null,
    });
  });
}

for (const expression of [
  'const f = ! /a"b/.test(value);',
  'const f = !! /a"b/.test(value);',
  'function f() { return ! /a"b/.test(value); }',
  'if (condition) ! /a"b/.test(value);',
  'while (condition) ! /a"b/.test(value);',
  'const f = value\n! /a"b/.test(value);',
  'const f = value /*\n*/ ! /a"b/.test(value);',
  'export default ! /a"b/.test(value);',
  'const f = value ! /a"b/.test(value);',
  'const f = value /* */ ! /a"b/.test(value);',
  'const f = value // line ! /a"b/.test(value);',
  'const f = value !== /a"b/;',
  'const f = ! /require("phantom")/;',
  'const element = <View>{! /a"b/.test(value)}</View>;',
]) {
  test(`prefix logical-not still admits a real regex: ${expression}`, () => {
    const source = expression + '\nimport "fixture";';
    assert.equal(scanRegion(source).tokens.filter((token) => token.type === 'regex').length, 1);
    assert.deepEqual(scanModuleSpecifiers(source), {
      specifiers: ['fixture'],
      unknownReason: null,
    });
    checkSelection(source, { jsx: expression.includes('<View') });
  });
}

test('the outer template retains operand context without losing embedded module edges', () => {
  const source = 'const ratio = `in ${require("nested")}`! / require("fixture") / 2;';
  assert.deepEqual(scanModuleSpecifiers(source), {
    specifiers: ['nested', 'fixture'],
    unknownReason: null,
  });
  checkSelection(source);
  const nestedAssertion = 'const ratio = `${value!}` / require("fixture") / 2;';
  assert.deepEqual(scanModuleSpecifiers(nestedAssertion), {
    specifiers: ['fixture'],
    unknownReason: null,
  });
  checkSelection(nestedAssertion);
});

test('a TypeScript assertion in a JSX expression is still division', () => {
  const source = 'const element = <View>{value! / require("fixture") / 2}</View>;';
  assert.deepEqual(scanModuleSpecifiers(source), { specifiers: ['fixture'], unknownReason: null });
  checkSelection(source, { jsx: true });
});

for (const source of [
  'const element = <View>value ! / " {require("fixture")} " /</View>;',
  'const element = < // tag  View>value ! / " {require("fixture")} " /</View>;',
  'const element = <View>value ! / " {require("fixture")} " /</ // tag  View>;',
  'const ratio = {}! / require("fixture") / 2;',
  'const compares = value > ! /a"b/.test(value); import "fixture";',
  'for (const item of ! /a"b/.test(value)) { require("fixture"); }',
]) {
  test(`ambiguous expression context never hides required checks: ${source}`, () => {
    checkSelection(source, { jsx: source.includes('</'), known: false, unknownOnly: true });
  });
}

test('a malformed prefix regex remains fail-closed in the actual selector', () => {
  checkSelection('const f = ! /unclosed\nimport "fixture";', { known: false, unknownOnly: true });
});
