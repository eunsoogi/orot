import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const diagnosticID = 'com.orot.mobile.background-routing-diagnostic';

export function verifyPhysicalRoutingIsolation(info, signed) {
  assert.equal(info.CFBundleIdentifier, diagnosticID, 'Expected the isolated diagnostic app');
  assert.deepEqual(info.BGTaskSchedulerPermittedIdentifiers, [
    `${diagnosticID}.conversation.*`,
    `${diagnosticID}.icloud-backup`,
  ]);
  const prefix = info.OrotRoutingDiagnosticAppIDPrefix;
  assert.match(prefix ?? '', /^[A-Z0-9]{10}$/);
  const applicationID = `${prefix}.${diagnosticID}`;
  assert.equal(signed['application-identifier'], applicationID);
  assert.deepEqual(signed['keychain-access-groups'], [applicationID]);
  for (const key of [
    'com.apple.security.application-groups',
    'com.apple.developer.icloud-container-identifiers',
    'com.apple.developer.icloud-container-development-container-identifiers',
    'com.apple.developer.ubiquity-container-identifiers',
    'com.apple.developer.ubiquity-kvstore-identifier',
  ]) {
    assert.equal(signed[key], undefined, `Unexpected shared storage entitlement: ${key}`);
  }
  assert.equal(signed['get-task-allow'], true, 'Expected a development-signed app');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [app] = process.argv.slice(2);
  assert.ok(app, 'Usage: verify-physical-routing-diagnostic.mjs <signed Orot.app>');
  execFileSync('codesign', ['--verify', '--strict', app]);
  const signedPlist = execFileSync('codesign', ['-d', '--entitlements', ':-', app], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const readPlist = (path, input) =>
    JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', path], { input }));
  verifyPhysicalRoutingIsolation(readPlist(join(app, 'Info.plist')), readPlist('-', signedPlist));
  console.log(
    'PASS physical routing diagnostic bundle, scheduler prefix and signed storage isolation',
  );
}
