import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  DIRECT_FILE_READER_HELPERS,
  VERIFIED_DIRECT_FILE_READER_INVENTORY,
  discoverDirectFileReaderTests,
  resolveActiveDirectFileReaders,
} from '../mobile-direct-reader-inventory.mjs';

test('verified direct file reader inventory covers at least 22 direct readers and matches repository', () => {
  const discovered = discoverDirectFileReaderTests();
  const fsReaders = discovered.filter((entry) => entry.kind.includes('fs-read'));
  assert.ok(
    fsReaders.length >= 22,
    `expected at least 22 direct fs-reading tests, found ${fsReaders.length}`,
  );
  assert.deepEqual(
    VERIFIED_DIRECT_FILE_READER_INVENTORY,
    discovered,
    'direct file reader inventory drifted from live mobile tests; update VERIFIED_DIRECT_FILE_READER_INVENTORY',
  );
});

test('resolveActiveDirectFileReaders includes every verified reader present on disk', () => {
  const active = resolveActiveDirectFileReaders();
  assert.ok(active.length >= 29);
  for (const entry of VERIFIED_DIRECT_FILE_READER_INVENTORY) {
    assert.ok(active.includes(entry.path), `missing active direct reader ${entry.path}`);
  }
  assert.ok(DIRECT_FILE_READER_HELPERS.length >= 5);
});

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
