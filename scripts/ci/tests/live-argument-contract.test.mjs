import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const only = (source, pattern) => {
  const found = [...source.matchAll(pattern)];
  assert.equal(found.length, 1, String(pattern));
  return found[0][1];
};

const native = read('apps/mobile/ios/OrotMobile/LiveCommonToolCatalog.swift');
const appFiles = 'apps/mobile/src/voiceConversation/';

// Both ends of a voice call check a tool request. A value that only one of them
// accepts ends the call or leaves the model without an answer (#4742).
test('native and the app bound the arguments of a voice tool by the same number', () => {
  assert.equal(
    only(native, /static let argumentLimit = (.+)\n/gu),
    only(read(appFiles + 'stockLiveToolCatalog.ts'), /const liveArgumentLimit = (.+);\n/gu),
  );
});

test('native and the app bound the result of every voice read by the same number', () => {
  const app = only(read(appFiles + 'stockLiveToolCatalog.ts'), /const liveResultLimit = (.+);\n/gu);
  assert.equal(only(native, /static let resultLimit = (.+)\n/gu), app);
  assert.equal(app, '32 * 1024');
});

test('native admits exactly the answer the app gives to arguments it cannot run', () => {
  assert.equal(
    only(native, /static let argumentsNotRun = #"(.+)"#\n/gu),
    only(read(appFiles + 'liveArgumentsNotRun.ts'), /const liveArgumentsNotRun =\s+'(.+)';\n/gu),
  );
});
