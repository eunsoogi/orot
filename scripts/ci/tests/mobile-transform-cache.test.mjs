import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const { steps } = yaml.load(
  readFileSync(join(root, '.github/workflows/unit-test-lane.yml'), 'utf8'),
).jobs.test;
const step = (name) => steps.find((entry) => entry.name === name);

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

test('the transform cache key covers its inputs and a miss cannot fail the lane', () => {
  const locate = step('Locate transformed test code');
  for (const input of [
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'vendor/patches/**',
    'apps/mobile/jest.config.js',
    'apps/mobile/babel.config.js',
    'scripts/jest/fast-transformer.cjs',
    'scripts/jest/test-map-support.cjs',
  ])
    assert.ok(locate.env.INPUTS.includes(`'${input}'`), input);
  assert.match(locate.run, /process\.versions\.node/);
  const restore = step('Restore transformed test code');
  const save = step('Save transformed test code');
  for (const { uses } of [restore, save]) assert.match(uses, /@[a-f0-9]{40}$/);
  assert.equal(restore['continue-on-error'], true);
  assert.equal(save['continue-on-error'], true);
  assert.equal(restore.with.path, save.with.path);
  assert.equal(restore.with.key, save.with.key);
  assert.equal(restore.with['restore-keys'], '${{ steps.transform.outputs.key }}');
});

test('only one daily or manual main shard saves, and release lanes never read the cache', () => {
  const restore = step('Restore transformed test code');
  const save = step('Save transformed test code');
  // Release passes no shard assignment; daily runs transform everything again.
  assert.equal(
    restore.if,
    "${{ inputs.mobile_shards != '' && github.event_name == 'pull_request' }}",
  );
  for (const condition of [
    "inputs.lane == 'mobile-1'",
    "github.ref == 'refs/heads/main'",
    "(github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')",
  ])
    assert.ok(save.if.includes(`&& ${condition}`), condition);
  assert.ok(save.if.startsWith("${{ inputs.mobile_shards != ''"));
});
