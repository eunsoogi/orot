import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyFaceIdControlLog } from '../ios-authentication-evidence.mjs';
import { hostConnectionTest } from '../ios-test-preparation-contract.mjs';

test('current Face ID evidence requires a passing app-host receipt for the same owner', (t) => {
  const directory = mkdtempSync(join(import.meta.dirname, '.auth-evidence-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const controlLog = join(directory, 'biometric-controls.log');
  const udid = 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const bootstrap = { udid, profile: 'core', hostConnectionVerified: true };
  const writeLog = (ownerEvent) =>
    writeFileSync(
      controlLog,
      [
        ownerEvent,
        'FACE_ID_ACTION_BEGIN action=enroll',
        'FACE_ID_ACTION_SENT action=enroll',
        'FACE_ID_ACTION_BEGIN action=authorize',
        'FACE_ID_AUTHORIZATION_INPUT_SENT count=1',
        'FACE_ID_TEST_RESULT exit=0 authorization_inputs=1',
      ]
        .map((event) => `${event} udid=${udid}\n`)
        .join(''),
    );
  const writeBootstrap = (value) =>
    writeFileSync(join(directory, 'ui-bootstrap.json'), JSON.stringify(value));
  const writeObservation = (result) =>
    writeFileSync(
      join(directory, 'host-preparation.json'),
      JSON.stringify({
        profile: 'core',
        observations: [{ identifier: hostConnectionTest, result }],
      }),
    );
  const verify = () => verifyFaceIdControlLog(controlLog, udid);

  // Earlier full runs can still be aggregated from their recorded direct launch.
  writeLog('FACE_ID_OWNER_APP_LAUNCHED');
  assert.equal(verify().biometricAuthorizationInputs, 1);
  writeLog('FACE_ID_OWNER_HOST_VERIFIED');
  assert.throws(verify, { code: 'ENOENT' });
  writeBootstrap({ ...bootstrap, udid: 'bbbb2222-bbbb-bbbb-bbbb-bbbbbbbbbbbb' });
  writeObservation('Passed');
  assert.throws(verify, /owner Simulator/);
  writeBootstrap(bootstrap);
  writeObservation('Failed');
  assert.throws(verify, /did not pass/);
  writeObservation('Passed');
  assert.deepEqual(verify(), { ownerUdid: udid, biometricAuthorizationInputs: 1 });
});
