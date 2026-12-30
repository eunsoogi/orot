import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

test('Jest replaces damaged transformed code instead of running it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-transform-cache-'));
  const suite = 'src/layout/__tests__/settingsPagePresentation.test.ts';
  const run = () => {
    const args = ['--filter', '@orot/mobile', 'test:unit', '--runInBand', suite];
    const result = spawnSync('pnpm', [...args, `--cacheDirectory=${directory}`], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /Tests: +\d+ passed/);
  };
  try {
    run();
    const [name] = readdirSync(directory).filter((entry) => /^jest-transform-cache-/.test(entry));
    const cache = join(directory, name);
    const files = readdirSync(cache, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.endsWith('.map'))
      .map((entry) => join(entry.parentPath, entry.name));
    const original = files.map((path) => readFileSync(path, 'utf8'));
    assert.ok(files.length > 10);
    // Half of the files are cut short and half would throw if Jest trusted them.
    files.forEach((path, index) =>
      writeFileSync(
        path,
        index % 2
          ? original[index].slice(0, original[index].length / 2)
          : `${original[index].slice(0, 32)}\nthrow new Error('damaged cache');`,
      ),
    );
    run();
    assert.deepEqual(
      files.map((path) => readFileSync(path, 'utf8')),
      original,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
