import assert from 'node:assert/strict';
import test from 'node:test';
import { FINGERPRINT_VERSION, fingerprint } from '../ios-compile-proof.mjs';
import { selectIosCompile } from '../ios-compile-selection.mjs';
import { compileInputsFrom } from '../ios-compile-inputs.mjs';
import { commitFiles } from '../repository-files.mjs';
import { PROJECT, SCHEME, projectText, schemeText } from './fixtures/xcode-project.mjs';
import { createRepo } from './ios-compile-proof-fixtures.mjs';

const UI_TEST = 'apps/mobile/ios/UITests/JourneyUITests.swift';
const APP = 'apps/mobile/ios/App/View.swift';
const sources = { 'App/View.swift': ['App'], 'UITests/JourneyUITests.swift': ['UITests'] };

test('the main fingerprint and the pull request selection agree on every change', (t) => {
  assert.equal(FINGERPRINT_VERSION, 'ios-device-compile-v3');
  const { root, put } = createRepo(t);
  const start = {
    [PROJECT]: projectText(sources),
    [SCHEME]: schemeText(),
    [APP]: '',
    [UI_TEST]: '',
    '.github/workflows/ios-compile.yml': 'run: scripts/ci/compile-ios-app.sh\n',
    'scripts/ci/compile-ios-app.sh': 'node scripts/ci/reached.mjs\n',
    'scripts/ci/reached.mjs': '',
    'scripts/ci/test-inventory.mjs': '',
  };
  const base = put(start);
  const payload = { pull_request: { base: { sha: base }, head: { sha: base } } };
  for (const [path, text, compiles] of [
    [UI_TEST, '// changed\n', false],
    ['scripts/ci/test-inventory.mjs', '// changed\n', false],
    ['docs/notes.md', 'changed\n', false],
    [APP, '// changed\n', true],
    ['scripts/ci/reached.mjs', '// changed\n', true],
    [PROJECT, projectText(sources, { settings: 'changed' }), true],
    ['apps/mobile/ios/UITests/UnlistedUITests.swift', '// new\n', true],
  ]) {
    const before = fingerprint(base, { cwd: root });
    const changed = put({ ...start, [path]: text });
    const { compile } = selectIosCompile('pull_request', payload, {
      runDiff: () => 'M\0' + path + '\0',
      inputs: compileInputsFrom(commitFiles(root, changed)),
    });
    assert.equal(compile, compiles, path);
    assert.equal(fingerprint(changed, { cwd: root }) !== before, compiles, path);
  }
  // An unresolved import makes every path an input, for the fingerprint as well.
  const broken = { ...start, 'scripts/ci/reached.mjs': "import './gone.mjs';\n" };
  const key = fingerprint(put(broken), { cwd: root });
  const other = put({ ...broken, 'docs/notes.md': 'changed again\n' });
  assert.notEqual(fingerprint(other, { cwd: root }), key);
});
