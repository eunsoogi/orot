import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const native = 'apps/mobile/ios/OrotMobile/';
const read = (file) => readFileSync(native + file, 'utf8');
const keys = (plist) => [...plist.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]);

// The iCloud capability is unavailable to teams without the Apple Developer
// Program, so it must stay opt-in: the default signing inputs may not change.
test('default signing inputs carry no iCloud entitlement', () => {
  for (const file of [
    'OrotMobile.entitlements',
    'OrotMobile.routing-diagnostic.entitlements',
    'OrotMobile.simulator.entitlements',
  ]) {
    assert.equal(read(file).includes('icloud'), false, file);
  }
  const project = readFileSync('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj', 'utf8');
  const defaults = [...project.matchAll(/^\s*OROT_DEVICE_ENTITLEMENTS = ([^;]+);$/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual(defaults, [
    'OrotMobile/OrotMobile.entitlements',
    'OrotMobile/OrotMobile.entitlements',
  ]);
  assert.equal(project.includes('OrotMobile.iCloudBackup.entitlements'), false);
});

test('the opt-in entitlements add only CloudKit for the Orot container', () => {
  const plist = read('OrotMobile.iCloudBackup.entitlements');
  assert.deepEqual(keys(plist), [
    'com.apple.developer.healthkit',
    'com.apple.developer.icloud-container-identifiers',
    'com.apple.developer.icloud-services',
  ]);
  assert.match(
    plist,
    /<key>com\.apple\.developer\.icloud-container-identifiers<\/key>\s*<array>\s*<string>iCloud\.com\.orot\.mobile<\/string>\s*<\/array>/,
  );
  assert.match(
    plist,
    /<key>com\.apple\.developer\.icloud-services<\/key>\s*<array>\s*<string>CloudKit<\/string>\s*<\/array>/,
  );
});

test('the app reads the same build setting that selects the entitlements', () => {
  assert.match(
    read('Info.plist'),
    /<key>OrotDeviceEntitlementsFile<\/key>\s*<string>\$\(OROT_DEVICE_ENTITLEMENTS\)<\/string>/,
  );
  assert.match(read('ICloudBackupAvailability.swift'), /"OrotMobile\.iCloudBackup\.entitlements"/);
});

// Updating or deleting a synchronized Keychain item changes every device's copy,
// so the backup key service may only be added and read.
test('synchronized backup keys are never updated or deleted', () => {
  const service = 'com.orot.mobile.icloud-backup-key.v1';
  const owners = readdirSync(native)
    .filter((file) => /\.(swift|m|mm|h)$/.test(file))
    .filter((file) => read(file).includes(service));
  assert.deepEqual(owners, ['BackupKeychainStorage.swift']);
  const storage = read('BackupKeychainStorage.swift');
  assert.doesNotMatch(storage, /SecItemUpdate|SecItemDelete|kSecReturnPersistentRef/);
  assert.match(storage, /kSecAttrSynchronizable as String: kCFBooleanTrue/);
  assert.match(storage, /kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,/);
});
