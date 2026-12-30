import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { mobileTestInputs, scanInputs } from '../mobile-selection-inputs.mjs';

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

function discover(edits = {}) {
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
    return mobileTestInputs({ root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('transitive actual file/program reads remain selected, ordinary temporary writes do not', () => {
  const original = discover();
  assert.deepEqual(original.fileReaders, [testNamed('reader')]);
  assert.deepEqual(discover(), original);
  assert.deepEqual(Object.keys(original).sort(), ['fileReaders', 'tests']);
  const viaPackage = discover({
    'packages/shared/src/index.ts': "import { spawn } from 'node:child_process';",
  });
  assert.deepEqual(viaPackage.fileReaders, [testNamed('package'), testNamed('reader')]);
  const viaMock = discover({
    'apps/mobile/src/mocked.ts': "import { readFileSync } from 'node:fs'; readFileSync('x');",
  });
  assert.deepEqual(viaMock.fileReaders, [testNamed('mocked'), testNamed('reader')]);
  const viaSetup = discover({
    'apps/mobile/src/setupTarget.ts': "import { spawn } from 'node:child_process';",
  });
  assert.deepEqual(viaSetup.fileReaders, viaSetup.tests);
  assert.equal(scanInputs("import { spawn } from 'child_process';").readsFiles, true);
  assert.equal(scanInputs("import { rmSync } from 'node:fs'; rmSync('x');").readsFiles, false);
});
