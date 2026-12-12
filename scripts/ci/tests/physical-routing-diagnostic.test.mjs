import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyPhysicalRoutingIsolation } from '../verify-physical-routing-diagnostic.mjs';

const native = 'apps/mobile/ios/OrotMobile/';
const production = 'com.orot.mobile';
const diagnostic = `${production}.background-routing-diagnostic`;
const prefix = 'TESTPREFIX';
const read = (file) => readFileSync(native + file, 'utf8');

test('both build identities expand the same scheduler pattern and keep separate storage entitlements', () => {
  const info = read('Info.plist');
  const project = readFileSync('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj', 'utf8');
  assert.match(project, /OROT_APP_BUNDLE_IDENTIFIER = com\.orot\.mobile;/);
  assert.match(project, /OROT_DEVICE_ENTITLEMENTS = OrotMobile\/OrotMobile\.entitlements;/);
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = "\$\(OROT_APP_BUNDLE_IDENTIFIER\)";/);
  const entries =
    /<key>BGTaskSchedulerPermittedIdentifiers<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(info)?.[1];
  const patterns = [...(entries ?? '').matchAll(/<string>([^<]+)<\/string>/g)].map(
    (match) => match[1],
  );
  for (const id of [production, diagnostic]) {
    assert.deepEqual(
      patterns.map((pattern) => pattern.replace('$(PRODUCT_BUNDLE_IDENTIFIER)', id)),
      [`${id}.conversation.*`, `${id}.icloud-backup`],
    );
  }
  assert.deepEqual(
    [...read('OrotMobile.entitlements').matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]),
    ['com.apple.developer.healthkit'],
  );
  assert.match(
    read('OrotMobile.routing-diagnostic.entitlements'),
    /<key>keychain-access-groups<\/key>\s*<array>\s*<string>\$\(AppIdentifierPrefix\)\$\(PRODUCT_BUNDLE_IDENTIFIER\)<\/string>\s*<\/array>/,
  );
});

test('signed preflight rejects production identity, mismatched registration and shared Keychain access', () => {
  const appID = `${prefix}.${diagnostic}`;
  const info = {
    CFBundleIdentifier: diagnostic,
    BGTaskSchedulerPermittedIdentifiers: [
      `${diagnostic}.conversation.*`,
      `${diagnostic}.icloud-backup`,
    ],
    OrotRoutingDiagnosticAppIDPrefix: prefix,
  };
  const signed = {
    'application-identifier': appID,
    'keychain-access-groups': [appID],
    'get-task-allow': true,
  };
  verifyPhysicalRoutingIsolation(info, signed);
  assert.throws(() =>
    verifyPhysicalRoutingIsolation({ ...info, CFBundleIdentifier: production }, signed),
  );
  assert.throws(() =>
    verifyPhysicalRoutingIsolation(
      { ...info, BGTaskSchedulerPermittedIdentifiers: [`${production}.conversation.*`] },
      signed,
    ),
  );
  assert.throws(() =>
    verifyPhysicalRoutingIsolation(
      {
        ...info,
        BGTaskSchedulerPermittedIdentifiers: [
          `${diagnostic}.conversation.*`,
          `${production}.icloud-backup`,
        ],
      },
      signed,
    ),
  );
  for (const groups of [
    [`${prefix}.${production}`],
    [`${prefix}.*`],
    [appID, `${prefix}.${production}`],
  ]) {
    assert.throws(() =>
      verifyPhysicalRoutingIsolation(info, { ...signed, 'keychain-access-groups': groups }),
    );
  }
});
