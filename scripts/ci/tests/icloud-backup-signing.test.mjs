import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

test('the default device build asks only for HealthKit', () => {
  const plist = read('OrotMobile.entitlements');
  assert.deepEqual(keys(plist), ['com.apple.developer.healthkit']);
  assert.match(plist, /<key>com\.apple\.developer\.healthkit<\/key>\s*<true\s*\/>/);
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

// Updating or deleting a synchronized Keychain item changes every device's copy,
// so the backup key service may only be added and read, and only by its owner.
// Every tracked native source is scanned, in any directory, because a symbol
// reference or a service-free query could reach the same items.
const owner = 'apps/mobile/ios/OrotMobile/BackupKeychainStorage.swift';
const nativeSources = () =>
  execFileSync('git', ['ls-files', '-z', '--', '*.swift', '*.m', '*.mm', '*.h', '*.c', '*.cpp'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => file && !file.startsWith('vendor/'));

// Literals split with `+` (Swift, C++) or placed side by side (C, Objective-C)
// are joined before the service name is searched for.
const joinedLiterals = (source) => source.replace(/"\s*\+\s*@?"/g, '').replace(/"\s+@?"/g, '');
// The only accepted use of the synchronizable attribute outside the owner is a
// dictionary entry that turns synchronization off.
const localOnlyAttribute =
  /kSecAttrSynchronizable(?:\s+as\s+String)?\s*:\s*(?:false|@NO|kCFBooleanFalse)\b/g;

// Returns why a source other than the owner may not ship, or undefined.
export function backupKeyAccessViolation(source) {
  if (/icloud-backup-key/.test(joinedLiterals(source))) return 'names the backup key service';
  if (/\bBackupKeychainStorage\s*\.\s*service\b/.test(source))
    return 'references the backup key service';
  if (/kSecAttrSynchronizableAny/.test(source)) return 'queries synchronizable items';
  // Every other form (`=` assignment, a variable value, CFDictionarySetValue,
  // setObject:forKey:) could select synchronized items, so it is rejected.
  const uses = source.match(/\bkSecAttrSynchronizable\b/g)?.length ?? 0;
  const localOnly = source.match(localOnlyAttribute)?.length ?? 0;
  if (uses !== localOnly) return 'uses synchronizable Keychain items';
  return undefined;
}

test('only the backup key storage touches synchronizable Keychain items', () => {
  const sources = nativeSources();
  assert.ok(sources.includes(owner));
  assert.ok(
    sources.some((file) => file.startsWith('apps/mobile/ios/Navigation/')),
    'subdirectories are scanned',
  );
  const violations = sources
    .filter((file) => file !== owner)
    .map((file) => [file, backupKeyAccessViolation(readFileSync(file, 'utf8'))])
    .filter(([, reason]) => reason);
  assert.deepEqual(violations, []);
});

test('the backup key storage only adds and reads its private service', () => {
  const storage = readFileSync(owner, 'utf8');
  assert.match(storage, /private static let service = "com\.orot\.mobile\.icloud-backup-key\.v1"/);
  assert.doesNotMatch(
    storage,
    /SecItemUpdate|SecItemDelete|kSecReturnPersistentRef|kSecAttrSynchronizableAny/,
  );
  assert.match(storage, /kSecAttrSynchronizable as String: kCFBooleanTrue/);
  assert.match(storage, /kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,/);
});
