import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { resolveActiveDirectFileReaders } from '../mobile-direct-reader-inventory.mjs';

test('tests that load source text through nested support modules count as direct readers', () => {
  const root = mkdtempSync(join(tmpdir(), 'mobile-reader-'));
  const write = (path, text) => {
    mkdirSync(join(root, 'apps/mobile', dirname(path)), { recursive: true });
    writeFileSync(join(root, 'apps/mobile', path), text);
  };
  try {
    execFileSync('git', ['init', '--quiet', root]);
    write(
      'src/memory/testSupport/mockHook.ts',
      "require('../../../test-support/loadLocalEntryPoint')",
    );
    write('src/memory/testSupport/mockDetail.ts', "import './mockHook';");
    write('src/memory/testSupport/unrelated.ts', 'export const value = 1;');
    write('src/memory/nested.test.ts', "import './testSupport/mockDetail';");
    write('src/memory/plain.test.ts', "import './testSupport/unrelated';");
    assert.deepEqual(resolveActiveDirectFileReaders(root), [
      'apps/mobile/src/memory/nested.test.ts',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
