import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertAppHasNoLocalModelPayload,
  findTrackedLocalModelPath,
} from '../local-model-artifact-policy.mjs';

test('rejects known payload names, not runtime or metadata files', () => {
  const revision = '0123456789abcdef'.repeat(2) + '01234567';
  const received = `OrotMedGemmaReceived/${revision}.received`;
  const clean = [
    'Frameworks/LiteRTLM.xcframework/Info.plist',
    'fixture.json',
    `Imports/${revision}.received`,
    'OrotMedGemmaReceived/message.received',
  ];
  assert.equal(findTrackedLocalModelPath(clean), undefined);
  for (const name of ['fixture.litertlm', 'fixture.LITERTLM.PART', 'fixture.gguf.gz', received]) {
    assert.equal(findTrackedLocalModelPath([...clean, name]), name);
  }
});

test('inspects nested app names and link targets without reading the payload', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-model-policy-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = join(root, 'Orot.app');
  const assets = join(bundle, 'Assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, 'runtime.json'), '{}');
  assert.doesNotThrow(() => assertAppHasNoLocalModelPayload(bundle));
  const alias = join(assets, 'alias');
  symlinkSync('fixture.safetensors', alias);
  assert.throws(() => assertAppHasNoLocalModelPayload(bundle), /Local model payload bundled/);
  rmSync(alias);
  writeFileSync(join(assets, 'fixture.litertlm'), '');
  assert.throws(() => assertAppHasNoLocalModelPayload(bundle), /Local model payload bundled/);
});

test('runs the CLI guard through a symbolic link', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-model-policy-cli-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = join(root, 'Orot.app');
  mkdirSync(bundle);
  const alias = join(root, 'guard.mjs');
  symlinkSync(fileURLToPath(new URL('../local-model-artifact-policy.mjs', import.meta.url)), alias);
  const run = () =>
    spawnSync(process.execPath, [alias, '--app-bundle', bundle], { encoding: 'utf8' });
  const received = join(bundle, 'OrotMedGemmaReceived');
  const revision = '0123456789abcdef'.repeat(2) + '01234567';
  mkdirSync(received);
  writeFileSync(join(bundle, `${revision}.received`), '');
  assert.equal(run().status, 0);
  writeFileSync(join(received, `${revision}.received`), '');
  const rejected = run();
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Local model payload bundled/);
});
