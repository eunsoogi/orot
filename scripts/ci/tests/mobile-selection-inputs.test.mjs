import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { mobileTestInputs, runtimeIdentity, scanInputs } from '../mobile-selection-inputs.mjs';

const RUNTIME = { node: '22.23.2', arch: 'x64', image: 'ubuntu24-1', timezone: 'UTC' };
const FILES = {
  'apps/mobile/jest.config.js':
    "module.exports = { setupFilesAfterEnv: ['test-support/setup.js'] };",
  'apps/mobile/test-support/setup.js': "require('../src/setupTarget');",
  'apps/mobile/src/setupTarget.ts': 'export const ready = true;',
  'apps/mobile/src/leaf.ts': 'export const leaf = 1;',
  'apps/mobile/src/middle.ts': "export { leaf } from './leaf';",
  'apps/mobile/src/mocked.ts': 'export const mocked = 1;',
  'apps/mobile/src/other.ts': 'export const other = 1;',
  'apps/mobile/src/copy.json': '{}',
  'apps/mobile/src/leaf.test.ts': "import { leaf } from './middle';",
  'apps/mobile/src/mocked.test.ts': "jest.mock('./mocked');",
  'apps/mobile/src/package.test.ts': "import { shared } from '@orot/shared';",
  'apps/mobile/src/reader.test.ts': "import { source } from './testSupport/reader';",
  'apps/mobile/src/temporary.test.ts': "import { open } from './testSupport/temporary';",
  'apps/mobile/src/dynamic.test.ts': 'const load = (name) => require(name);',
  'apps/mobile/src/testSupport/reader.ts':
    "import { readFileSync } from 'node:fs'; export const source = readFileSync('x');",
  'apps/mobile/src/testSupport/temporary.ts':
    "const { mkdtempSync, rmSync } = require('node:fs'); export const make = mkdtempSync;",
  'packages/shared/package.json': '{"name":"@orot/shared","main":"src/index.ts"}',
  'packages/shared/src/index.ts': 'export const shared = 1;',
  'docs/guide.md': 'guide',
  'pnpm-lock.yaml': 'lock',
};
const testNamed = (name) => `apps/mobile/src/${name}.test.ts`;

function digest(edits = {}, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mobile-inputs-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  try {
    mkdirSync(join(root, 'apps/mobile/e2e'), { recursive: true });
    for (const [path, content] of Object.entries({ ...FILES, ...edits })) {
      if (content === null) continue;
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'fixture');
    return mobileTestInputs({ root, baseSha: 'base', runtime: RUNTIME, ...options });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const original = digest();
const changedTests = (after) =>
  Object.keys(original.digests).filter((name) => after.digests[name] !== original.digests[name]);

test('identical inputs repeat their digests', () => {
  assert.deepEqual(digest(), original);
  assert.deepEqual(
    Object.keys(original.digests),
    ['leaf', 'mocked', 'package', 'temporary'].map(testNamed),
  );
});

test('a source edit changes only the tests that can load it', () => {
  const edited = (path) => changedTests(digest({ [path]: `${FILES[path]}\n// edited` }));
  assert.deepEqual(edited('apps/mobile/src/leaf.ts'), [testNamed('leaf')]);
  assert.deepEqual(edited('apps/mobile/src/mocked.ts'), [testNamed('mocked')]);
  assert.deepEqual(edited('packages/shared/src/index.ts'), [testNamed('package')]);
  assert.deepEqual(edited(testNamed('leaf')), [testNamed('leaf')]);
  assert.deepEqual(edited('apps/mobile/src/other.ts'), []);
  assert.deepEqual(edited('docs/guide.md'), []);
  // Setup files run before every test.
  assert.equal(edited('apps/mobile/src/setupTarget.ts').length, 4);
});

test('shared files, new or removed modules, the base commit and the runtime change every digest', () => {
  const variants = [
    digest({ 'pnpm-lock.yaml': 'lock 2' }),
    digest({ 'apps/mobile/src/copy.json': '{"a":1}' }),
    digest({ 'apps/mobile/jest.config.js': `${FILES['apps/mobile/jest.config.js']}\n` }),
    digest({ 'scripts/tool.mjs': '' }),
    digest({ 'apps/mobile/src/leaf.ios.ts': 'export const leaf = 2;' }),
    digest({ 'apps/mobile/src/other.ts': null }),
    digest({}, { baseSha: 'next' }),
    digest({}, { runtime: { ...RUNTIME, node: '22.23.3' } }),
    digest({}, { runtime: { ...RUNTIME, image: 'ubuntu24-2' } }),
  ];
  for (const variant of variants) assert.equal(changedTests(variant).length, 4);
  // Without a known runtime no earlier result is comparable.
  assert.deepEqual(digest({}, { runtime: null }).digests, {});
  assert.equal(runtimeIdentity({}), null);
});

test('tests with inputs outside the import graph always run', () => {
  assert.match(original.alwaysRun[testNamed('reader')], /^reads-files/);
  assert.match(original.alwaysRun[testNamed('dynamic')], /^dynamic-module-loader/);
  assert.deepEqual(original.fileReaders, [testNamed('reader')]);
  const broken = digest({ [testNamed('leaf')]: "import './missing';" });
  assert.match(broken.alwaysRun[testNamed('leaf')], /^unresolved-import/);
  assert.equal(scanInputs('jest.requireActual(name);').opaque, 'dynamic-jest-module');
  assert.equal(scanInputs("jest.requireActual<typeof import('./a')>('./a');").opaque, null);
  assert.match(scanInputs("import { spawn } from 'child_process';").opaque, /starts-programs/);
});
