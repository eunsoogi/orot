import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const appRequire = createRequire(resolve('apps/mobile/package.json'));

test('UTF-8 polyfill uses a real optional Buffer and preserves native fallback', () => {
  const source = readFileSync(appRequire.resolve('fast-text-encoding'), 'utf8');
  for (const buffer of [undefined, Buffer]) {
    const sandbox = { Uint8Array, Uint16Array, ArrayBuffer, Buffer: buffer };
    runInNewContext(source, sandbox);
    const encoder = new sandbox.TextEncoder();
    const decoder = new sandbox.TextDecoder();
    const text = 'plain 한글 🙂';
    assert.equal(decoder.decode(encoder.encode(text)), text);
    assert.throws(() => new sandbox.TextDecoder('utf-8', { fatal: true }), /unsupported/);
    assert.throws(() => decoder.decode(new Uint8Array(), { stream: true }), /unsupported/);
  }
});
