import assert from 'node:assert/strict';
import test from 'node:test';
import { compileInputsFrom, isIosCompileInput } from '../ios-compile-inputs.mjs';
import { loadCompileInputs, selectIosCompile } from '../ios-compile-selection.mjs';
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

const FILES = {
  [PROJECT]: projectText({
    'App/View.swift': ['App'],
    'UITests/JourneyUITests.swift': ['UITests'],
  }),
  [SCHEME]: schemeText(),
  [APP]: '',
  [UI_TEST]: '',
  'package.json': JSON.stringify({ scripts: { postinstall: 'node scripts/ci/after-install.mjs' } }),
  'apps/mobile/package.json': JSON.stringify({
    scripts: { pods: 'bash ../../scripts/ci/pods.sh', other: 'node ../../scripts/ci/other.mjs' },
  }),
  '.github/workflows/ios-compile.yml':
    'steps:\n  - uses: ./.github/actions/native\n  - run: node scripts/ci/entry.mjs\n',
  '.github/actions/native/action.yml':
    'steps:\n  - uses: ./.github/actions/nested\n  - run: pnpm --filter mobile pods --deployment\n',
  '.github/actions/native/data.txt': '',
  '.github/actions/nested/action.yml':
    'env: { RUBYOPT: "-r${{ github.workspace }}/scripts/ci/hook.rb" }\n',
  '.github/actions/unused/action.yml': 'steps:\n  - run: node scripts/ci/unused.mjs\n',
  'scripts/ci/entry.mjs':
    "import { a } from './lib/direct.mjs';\nconst b = join(here, 'sibling.mjs');\n" +
    "const c = await import('./lazy.mjs');\nreadFileSync('scripts/ci/policy.json');\n",
  'scripts/ci/lib/direct.mjs': "export { a } from '../deep.mjs';\n",
  'scripts/ci/deep.mjs': "import { shared } from '../../packages/domain/shared.ts';\n",
  'packages/domain/shared.ts': "export * from './leaf.ts';\n",
  'packages/domain/leaf.ts': '',
  ...Object.fromEntries(
    ['sibling.mjs', 'lazy.mjs', 'policy.json', 'pods.sh', 'hook.rb', 'after-install.mjs']
      .concat('other.mjs', 'unused.mjs', 'test-inventory.mjs')
      .map((name) => ['scripts/ci/' + name, '']),
  ),
};
const inputsOf = (extra = {}) => compileInputsFrom(listing({ ...FILES, ...extra }));

test('every tool the compile job reaches is an input and no other tool is', () => {
  const inputs = inputsOf();
  assert.deepEqual(inputs.tools.unresolved, []);
  const unreached = ['other', 'unused', 'test-inventory'].map((name) => `scripts/ci/${name}.mjs`);
  for (const path of Object.keys(FILES))
    if (/^(?:scripts|\.github|packages)\//.test(path))
      assert.equal(
        isIosCompileInput(path, inputs),
        !unreached.includes(path) && !path.includes('/unused/'),
        path,
      );
});

test('a module named as data is still followed when a tool imports it', () => {
  // Pending paths are taken from the end, so try both orders.
  for (const order of [0, 1]) {
    const lines = ["readFileSync('packages/domain/shared.ts');", "import './deep.mjs';"];
    if (order) lines.reverse();
    const inputs = inputsOf({ 'scripts/ci/entry.mjs': lines.join('\n') });
    assert.equal(isIosCompileInput('packages/domain/leaf.ts', inputs), true);
  }
});

test('a change only to unreached tools or test-target sources allocates no Mac', () => {
  const inputs = inputsOf();
  const selection = select(inputs, ...modified(UI_TEST, 'scripts/ci/test-inventory.mjs'));
  assert.deepEqual(selection, { compile: false, reason: 'no-native-inputs', paths: [] });
  for (const path of [APP, PROJECT, 'scripts/ci/deep.mjs', 'vendor/patches/a.patch'])
    assert.equal(select(inputs, ...modified(UI_TEST, path)).compile, true, path);
});

test('deleted and renamed inputs still compile from either side', () => {
  // A deletion is evaluated on a tree that no longer has the file; the reader still names it.
  const without = (path) => {
    const files = { ...FILES };
    delete files[path];
    return compileInputsFrom(listing(files));
  };
  const spare = 'docs/old.md';
  for (const path of ['scripts/ci/sibling.mjs', '.github/actions/native/data.txt', UI_TEST, APP])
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
});

test('an unreadable project keeps every file under the iOS directory', () => {
  const inputs = inputsOf({ [PROJECT]: '{ objects = {' });
  assert.equal(select(inputs, ['M', UI_TEST]).compile, true);
});

for (const [name, extra] of Object.entries({
  'a missing import': { 'scripts/ci/entry.mjs': "import './gone.mjs';\n" },
  'a computed import': { 'scripts/ci/entry.mjs': 'await import(target);\n' },
  'a computed import path': { 'scripts/ci/entry.mjs': 'await import(`./${name}`);\n' },
  'a computed script name': { 'scripts/ci/pods.sh': 'node "scripts/ci/$mode.mjs"\n' },
  'a listing of its own directory': {
    'scripts/ci/entry.mjs': 'readdirSync(new URL(".", import.meta.url));\n',
  },
  'a missing local action': {
    '.github/actions/native/action.yml': 'steps:\n  - uses: ./.github/actions/gone\n',
  },
}))
  test(`${name} in a reached tool selects the Mac for any change`, () => {
    const selection = select(inputsOf(extra), ['M', 'docs/guide.md']);
    assert.equal(selection.compile, true);
    assert.equal(selection.reason, 'compile-inputs-unresolved');
  });

test('a reached tool that names a tool directory keeps the whole directory', () => {
  const inputs = inputsOf({ 'scripts/ci/pods.sh': 'ls "$root/scripts/ci/lib"\n' });
  assert.equal(select(inputs, ['A', 'scripts/ci/lib/added.txt']).compile, true);
  const whole = inputsOf({ 'scripts/ci/pods.sh': 'ls scripts/ci/\n' });
  assert.equal(select(whole, ['M', 'scripts/ci/test-inventory.mjs']).compile, true);
});

test('the shipping job reaches its build tools but not test inventories or policy scripts', () => {
  const inputs = loadCompileInputs();
  assert.deepEqual(inputs.tools.unresolved, []);
  for (const path of [
    'scripts/ci/compile-ios-app.sh',
    'scripts/ci/run-command.sh',
    'scripts/ci/ios-compile-selection.mjs',
    'scripts/ci/ios-compile-cache.mjs',
    'scripts/ci/ios-cache-inputs.mjs',
    'scripts/ci/prepare-ios-pods.sh',
    'scripts/ci/verify-ios-fabric-registrations.mjs',
    'scripts/ci/cocoapods-null-byte-diagnostic.rb',
    'scripts/ci/warning-marker-scanner.mjs',
    'scripts/ci/live-stock-health-attestation.mjs',
    'scripts/ci/verify-onnx-artifact-cache.mjs',
    'scripts/ci/change-record.mjs',
    '.github/actions/ios-onnx-artifact-cache/action.yml',
    '.github/actions/pnpm-lockfile-verification/action.yml',
    'apps/mobile/ios/OrotTestSupport/OrotFailFastTestCase.swift',
    'apps/mobile/ios/OrotIntegrationTests/OrotFaceIDTestSupport.h',
  ])
    assert.equal(select(inputs, ['M', path]).compile, true, path);
  for (const path of [
    'scripts/ci/ios-test-inventory.mjs',
    'scripts/ci/reviewed-screen-observers.mjs',
    'scripts/ci/tests/ios-test-inventory.test.mjs',
    '.github/actions/ios-test-cohort-run/action.yml',
    'apps/mobile/ios/OrotUITests/UITestConditions.swift',
    'apps/mobile/ios/OrotIntegrationTests/NavigationFadeIntegrationTests.m',
  ])
    assert.equal(select(inputs, ['M', path]).compile, false, path);
});
