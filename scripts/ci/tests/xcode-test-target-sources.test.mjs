import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutFiles } from '../repository-files.mjs';
import { parseOpenStep, testTargetSources } from '../xcode-test-target-sources.mjs';
import { PROJECT, SCHEME, listing, projectText, schemeText } from './fixtures/xcode-project.mjs';

const IOS = 'apps/mobile/ios/';
const SOURCES = {
  'App/View.swift': ['App'],
  'App/Bridge.m': ['App'],
  'UITests/JourneyUITests.swift': ['UITests'],
  'UnitTests/StoreTests.swift': ['UnitTests'],
  'UnitTests/KeychainTests.m': ['UnitTests'],
  'Support/Shared.swift': ['UITests', 'UnitTests'],
  'UITests/Header.h': ['UITests'],
  'UITests/fixture.json': ['UITests'],
};
const PROVEN = [
  'UITests/JourneyUITests.swift',
  'UnitTests/KeychainTests.m',
  'UnitTests/StoreTests.swift',
];

/** Evaluate a project; `extra` replaces or adds files and undefined removes one. */
function proven({ sources = SOURCES, options, extra = {}, symlinks } = {}) {
  const contents = Object.fromEntries(Object.keys(SOURCES).map((path) => [IOS + path, '']));
  Object.assign(contents, { [PROJECT]: projectText(sources, options), [SCHEME]: schemeText() });
  Object.assign(contents, extra);
  for (const path of Object.keys(contents)) if (contents[path] === undefined) delete contents[path];
  const found = testTargetSources(listing(contents, symlinks), PROJECT, SCHEME);
  return [...found].map((path) => path.slice(IOS.length)).sort();
}

test('only sources that one test target compiles are proven', () => {
  assert.deepEqual(proven(), PROVEN);
});

test('a file missing from the project is not proven', () => {
  assert.deepEqual(proven({ extra: { [IOS + 'UITests/UnlistedUITests.swift']: '' } }), PROVEN);
});

test('a test source that also joins or moves to the app target is not proven', () => {
  for (const targets of [['App'], ['App', 'UITests']])
    assert.deepEqual(
      proven({ sources: { ...SOURCES, 'UITests/JourneyUITests.swift': targets } }),
      PROVEN.slice(1),
    );
  // A second reference that differs only in case is the same file on the build Mac.
  assert.deepEqual(
    proven({ sources: { ...SOURCES, 'uitests/journeyuitests.swift': ['App'] } }),
    PROVEN.slice(1),
  );
});

test('a test source that a target copies instead of compiling is not proven', () => {
  const copied = projectText(SOURCES).replace(
    'SUITests = {isa = PBXSourcesBuildPhase',
    'SUITests = {isa = PBXResourcesBuildPhase',
  );
  assert.deepEqual(proven({ extra: { [PROJECT]: copied } }), PROVEN.slice(1));
});

test('a folder that the app uses keeps every file below it', () => {
  assert.deepEqual(proven({ sources: { ...SOURCES, UITests: ['App'] } }), PROVEN.slice(1));
});

test('a test source named by a build setting or script is not proven', () => {
  const options = { settings: '-include UITests/JourneyUITests.swift' };
  assert.deepEqual(proven({ options }), PROVEN.slice(1));
});

test('a C source that app code includes is not proven', () => {
  const include = (text) => proven({ extra: { [IOS + 'App/Bridge.m']: text } });
  assert.deepEqual(include('#import "../UnitTests/KeychainTests.m"\n'), [PROVEN[0], PROVEN[2]]);
  // A macro operand could name any file.
  assert.deepEqual(include('#include TEST_SOURCE\n'), [PROVEN[0], PROVEN[2]]);
  assert.deepEqual(include('#import <React/RCTBridge.h>\n'), PROVEN);
});

test('a test target that the app build runs or depends on proves nothing', () => {
  const running = { App: 'YES', UnitTests: 'YES' };
  assert.deepEqual(proven({ extra: { [SCHEME]: schemeText(running) } }), PROVEN.slice(0, 1));
  assert.deepEqual(proven({ options: { dependencies: { App: 'UITests' } } }), PROVEN.slice(1));
});

test('an unreadable project or scheme and symbolic links prove nothing', () => {
  for (const extra of [
    { [PROJECT]: undefined },
    { [PROJECT]: projectText(SOURCES).slice(0, -20) },
    { [PROJECT]: projectText(SOURCES).replace('path = "App/View.swift"; sourceTree', 'path') },
    { [PROJECT]: projectText(SOURCES).replace('sourceTree = "<group>"', 'sourceTree = CUSTOM') },
    { [SCHEME]: undefined },
    { [SCHEME]: '<Scheme></Scheme>' },
  ])
    assert.deepEqual(proven({ extra }), []);
  assert.deepEqual(proven({ symlinks: [IOS + 'App/View.swift'] }), []);
});

test('the property list reader keeps quoted, commented and nested values', () => {
  const parsed = parseOpenStep(
    '// x\n{ a = "b \\"c\\" /* kept */"; /* d */ e = ( 1, { f = g; }, ); }',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), {
    a: 'b "c" /* kept */',
    e: ['1', { f: 'g' }],
  });
  for (const text of ['{ a = 1 }', '{ a = 1; a = 2; }', '{ a = (1 2); }', '{ } x', '"open'])
    assert.throws(() => parseOpenStep(text), text);
});

test('the shipping project proves its test sources and no app, shared or header file', () => {
  const files = checkoutFiles('.');
  const found = [...testTargetSources(files, PROJECT, SCHEME)];
  assert.ok(found.length > 200, `only ${found.length} test sources were proven`);
  for (const path of found)
    assert.match(path, /^apps\/mobile\/ios\/Orot(?:UITests|IntegrationTests)\/.+\.(?:swift|mm?)$/);
});
