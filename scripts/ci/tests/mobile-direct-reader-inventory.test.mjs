import assert from 'node:assert/strict';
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
