import assert from 'node:assert/strict';
import test from 'node:test';
import {
  verifyAppleModelSymbols,
  verifyOrotMinimumOSVersion,
} from '../verify-apple-model-product.mjs';

const mock = '_OBJC_CLASS_$_OrotAppleModelMock';
const sdk = '_$s16FoundationModels20LanguageModelSessionC';

test('the app artifact minimum must be exactly iOS 17.0', () => {
  assert.equal(verifyOrotMinimumOSVersion('17.0'), '17.0');
  for (const value of [undefined, null, '', '15.1', '16.7', '17', '17.0.1', '26.0'])
    assert.throws(() => verifyOrotMinimumOSVersion(value), /minimum iOS 17.0/);
});

test('production requires real SDK calls and cannot contain the test mock endpoint', () => {
  assert.deepEqual(verifyAppleModelSymbols('production', sdk), {
    profile: 'production',
    modelExecution: 'apple-sdk',
    mockEndpoint: false,
    realSession: true,
  });
  for (const symbols of ['', mock, sdk + '\n' + mock])
    assert.throws(() => verifyAppleModelSymbols('production', symbols), /boundary/);
});

test('integration test products must contain the mock and cannot silently invoke the real session', () => {
  assert.equal(verifyAppleModelSymbols('integration-test', mock).modelExecution, 'mock');
  for (const symbols of ['', sdk, mock + '\n' + sdk])
    assert.throws(() => verifyAppleModelSymbols('integration-test', symbols), /boundary/);
  assert.throws(() => verifyAppleModelSymbols('unknown', mock), /Unknown/);
});
