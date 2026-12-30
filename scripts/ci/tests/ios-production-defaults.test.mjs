import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyProductionDefaults } from '../ios-production-defaults-policy.mjs';

const env = { GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1' };
const context = {
  sourceSha: env.GITHUB_SHA,
  runId: '123',
  attempt: '1',
  inputDigest: 'b'.repeat(64),
  signingInputDigest: 'c'.repeat(64),
  xcode: 'Xcode 27.2\nBuild version 18A123',
  sdk: '27.2',
  developerDirectory: '/Applications/Xcode_27.2.app/Contents/Developer',
};
const receipt = () => ({
  schemaVersion: 1,
  passed: true,
  obligation: 'simulator-keychain-defaults',
  context: { ...context },
});

test('same-run defaults require exact source, input and actual toolchain identity', () => {
  assert.doesNotThrow(() => verifyProductionDefaults(receipt(), env, context));
  for (const key of Object.keys(context)) {
    const changed = receipt();
    changed.context[key] += 'x';
    assert.throws(() => verifyProductionDefaults(changed, env, context));
  }
  for (const value of [
    undefined,
    null,
    {},
    { ...receipt(), passed: false },
    { ...receipt(), obligation: 'production-app' },
    { ...receipt(), schemaVersion: 2 },
  ])
    assert.throws(() => verifyProductionDefaults(value, env, context));
  for (const status of ['failed', 'skipped', 'cancelled', 'passed'])
    assert.throws(() => verifyProductionDefaults({ ...receipt(), passed: status }, env, context));
});
