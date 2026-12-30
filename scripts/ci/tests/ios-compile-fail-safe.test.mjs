import assert from 'node:assert/strict';
import test from 'node:test';
import { compileInputsFrom } from '../ios-compile-inputs.mjs';
import { loadCompileInputs, selectIosCompile } from '../ios-compile-selection.mjs';
import { MAC_CHECK_EXCLUSIONS } from '../mac-check-exclusions.mjs';
import { PROJECT, SCHEME, listing, projectText, schemeText } from './fixtures/xcode-project.mjs';

const sha = (digit) => digit.repeat(40);
const payload = { pull_request: { base: { sha: sha('a') }, head: { sha: sha('b') } } };
const select = (inputs, ...records) =>
  selectIosCompile('pull_request', payload, {
    inputs,
    runDiff: () => records.map((record) => record.join('\0') + '\0').join(''),
  });
const modified = (...paths) => paths.map((path) => ['M', path]);
const UI_TEST = 'apps/mobile/ios/UITests/JourneyUITests.swift';
const APP = 'apps/mobile/ios/App/View.swift';
const TOOL = 'scripts/ci/tool.mjs';
const EXCLUDED_TEST = 'scripts/ci/tests/tool.test.mjs';
const EXCLUDED_FILE = 'scripts/ci/mobile-direct-reader-inventory.mjs';

const FILES = {
  [PROJECT]: projectText({
    'App/View.swift': ['App'],
    'UITests/JourneyUITests.swift': ['UITests'],
  }),
  [SCHEME]: schemeText(),
  [APP]: '',
  [UI_TEST]: '',
  [TOOL]: '',
  [EXCLUDED_TEST]: '',
  [EXCLUDED_FILE]: '',
  '.github/actions/native/action.yml': '',
  'apps/mobile/package.json': '{}',
};
const inputsOf = (extra = {}) => compileInputsFrom(listing({ ...FILES, ...extra }));
/** A deletion is evaluated on a tree that no longer has the file. */
const without = (path) => {
  const files = { ...FILES };
  delete files[path];
  return compileInputsFrom(listing(files));
};

test('a change only to excluded tools or test-target sources allocates no Mac', () => {
  const only = select(inputsOf(), ...modified(UI_TEST, EXCLUDED_TEST, EXCLUDED_FILE));
  assert.deepEqual(only, { compile: false, reason: 'no-native-inputs', paths: [] });
  for (const path of [
    APP,
    PROJECT,
    TOOL,
    '.github/actions/native/action.yml',
    '.github/workflows/ios-compile.yml',
    'apps/mobile/ios/Podfile',
    'packages/domain/package.json',
    'vendor/patches/a.patch',
  ])
    assert.equal(select(inputsOf(), ...modified(UI_TEST, EXCLUDED_TEST, path)).compile, true, path);
});

test('a tool nobody has judged compiles, whatever its name, kind or directory', () => {
  for (const path of [
    'scripts/ci/new-helper',
    'scripts/ci/new.toml',
    'scripts/ci/rules/new.json',
    'scripts/ci/reviewed-new-list.mjs',
    'scripts/ci/mobile-direct-reader-inventory.mjs.bak',
    'scripts/ci/tests.mjs',
    'scripts/ci/Tests/new.mjs',
    'scripts/ci/lib/tests/new.mjs',
    '.github/actions/new/tests/new.sh',
  ])
    assert.equal(select(inputsOf(), ['A', path]).compile, true, path);
});

test('a rename across an exclusion compiles in both directions', () => {
  for (const excluded of [EXCLUDED_TEST, EXCLUDED_FILE])
    for (const outside of [TOOL, '.github/actions/native/action.yml', APP]) {
      assert.equal(select(without(excluded), ['R100', excluded, outside]).compile, true, outside);
      assert.equal(select(without(outside), ['R100', outside, excluded]).compile, true, outside);
    }
  // Removing an excluded file, or moving it where nothing is an input, changes no input.
  for (const record of [
    ['D', EXCLUDED_TEST],
    ['R100', EXCLUDED_TEST, 'scripts/ci/tests/renamed.test.mjs'],
    ['R100', EXCLUDED_TEST, 'docs/old.md'],
  ])
    assert.equal(select(without(EXCLUDED_TEST), record).compile, false, record.join(' '));
});

test('deleted and renamed inputs still compile from either side', () => {
  const spare = 'docs/old.md';
  for (const path of [TOOL, '.github/actions/native/action.yml', UI_TEST, APP])
    for (const record of [
      ['D', path],
      ['R100', path, spare],
      ['R100', spare, path],
    ])
      assert.equal(select(without(path), record).compile, true, record.join(' '));
});

test('a test source moved into the app target compiles', () => {
  const moved = projectText({ 'App/View.swift': ['App'], 'UITests/JourneyUITests.swift': ['App'] });
  assert.equal(select(inputsOf({ [PROJECT]: moved }), ['M', UI_TEST]).compile, true);
  const target = 'apps/mobile/ios/App/JourneyUITests.swift';
  assert.equal(select(without(UI_TEST), ['R100', UI_TEST, target]).compile, true);
});

test('an unreadable project keeps every file under the iOS directory', () => {
  const inputs = inputsOf({ [PROJECT]: '{ objects = {' });
  assert.equal(select(inputs, ['M', UI_TEST]).compile, true);
});

test('an unresolved import of a script phase stays an input under its own spelling', () => {
  const phase = 'inputPaths = (\n"$(SRCROOT)/../../../scripts/phase.mjs",\n);\n';
  const inputs = inputsOf({
    [PROJECT]: phase,
    'scripts/phase.mjs': "import '../packages/domain/gone.ts';\nimport './gone.mjs';\n",
  });
  // The second specifier is no repository path, so only the import rule can find it.
  for (const path of ['packages/domain/gone.ts', 'scripts/gone.mjs'])
    assert.equal(select(inputs, ['D', path]).compile, true, path);
});

test('a deleted Codegen spec compiles although the listing no longer has it', () => {
  const inputs = inputsOf({
    'apps/mobile/package.json': JSON.stringify({ codegenConfig: { jsSrcsDir: 'src/calendar' } }),
  });
  for (const name of ['WidgetNativeComponent.ts', 'NativeWidget.ts'])
    assert.equal(select(inputs, ['D', 'apps/mobile/src/calendar/' + name]).compile, true, name);
  assert.equal(select(inputs, ['D', 'apps/mobile/src/calendar/layout.ts']).compile, false);
});

test('the shipping project keeps its build tools and drops only proven files', () => {
  const inputs = loadCompileInputs();
  for (const path of [
    'scripts/ci/compile-ios-app.sh',
    'scripts/ci/ios-test-inventory.mjs',
    'scripts/ci/mac-check-exclusions.mjs',
    '.github/actions/ios-onnx-artifact-cache/action.yml',
    '.github/actions/ios-test-cohort-run/action.yml',
    'apps/mobile/ios/OrotTestSupport/OrotFailFastTestCase.swift',
    'apps/mobile/ios/OrotIntegrationTests/OrotFaceIDTestSupport.h',
  ])
    assert.equal(select(inputs, ['M', path]).compile, true, path);
  for (const path of [
    ...MAC_CHECK_EXCLUSIONS.map((entry) => (entry.endsWith('/') ? entry + 'a.test.mjs' : entry)),
    'apps/mobile/ios/OrotUITests/UITestConditions.swift',
    'apps/mobile/ios/OrotIntegrationTests/NavigationFadeIntegrationTests.m',
  ])
    assert.equal(select(inputs, ['M', path]).compile, false, path);
});
