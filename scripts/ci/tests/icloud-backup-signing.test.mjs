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

// iOS refuses a background task whose identifier Info.plist does not permit.
test('Info.plist permits both background tasks under the bundle identifier of the build', () => {
  const project = readFileSync('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj', 'utf8');
  // Both Debug and Release app configurations must use the same permitted-task prefix.
  assert.deepEqual(
    [...project.matchAll(/^\s*OROT_APP_BUNDLE_IDENTIFIER = ([^;]+);$/gm)].map((match) => match[1]),
    ['com.orot.mobile', 'com.orot.mobile'],
  );
  assert.equal(
    [...project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "\$\(OROT_APP_BUNDLE_IDENTIFIER\)";/g)]
      .length,
    2,
  );
  const permitted =
    /<key>BGTaskSchedulerPermittedIdentifiers<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(
      read('Info.plist'),
    )?.[1];
  assert.deepEqual(
    [...(permitted ?? '').matchAll(/<string>([^<]+)<\/string>/g)].map((match) => match[1]),
    ['$(PRODUCT_BUNDLE_IDENTIFIER).conversation.*', '$(PRODUCT_BUNDLE_IDENTIFIER).icloud-backup'],
  );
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

test('the app reads the same build setting that selects the entitlements', () => {
  assert.match(
    read('Info.plist'),
    /<key>OrotDeviceEntitlementsFile<\/key>\s*<string>\$\(OROT_DEVICE_ENTITLEMENTS\)<\/string>/,
  );
  assert.match(read('ICloudBackupAvailability.swift'), /"OrotMobile\.iCloudBackup\.entitlements"/);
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

test('the access rule catches symbol references and service-free queries', () => {
  for (const rogue of [
    'SecItemDelete([kSecAttrService as String: BackupKeychainStorage.service] as CFDictionary)',
    'let s = BackupKeychainStorage . service',
    '[kSecAttrSynchronizable as String: kSecAttrSynchronizableAny]',
    '[kSecAttrSynchronizable as String: kCFBooleanTrue as Any]',
    '[kSecAttrSynchronizable as String: true]',
    '@{(__bridge id)kSecAttrSynchronizable : @YES}',
    '"com.orot.mobile.icloud-backup-key.v1"',
    'q[kSecAttrService as String] = "com.orot.mobile." + "icloud-backup-key.v1"',
    '@"com.orot.mobile.icloud-" @"backup-key.v1"',
    'q[kSecAttrSynchronizable as String] = kCFBooleanTrue',
    'q[kSecAttrSynchronizable as String] = false\nq[kSecAttrSynchronizable as String] = true',
    'let flag: Any = kCFBooleanTrue as Any; [kSecAttrSynchronizable as String: flag]',
    'CFDictionarySetValue(query, kSecAttrSynchronizable, kCFBooleanTrue);',
    '[query setObject:@YES forKey:(__bridge id)kSecAttrSynchronizable];',
  ]) {
    assert.ok(backupKeyAccessViolation(rogue), rogue);
  }
  for (const allowed of [
    '[kSecAttrSynchronizable as String: false,',
    '(__bridge id)kSecAttrSynchronizable : @NO,',
    '[kSecAttrSynchronizable as String: kCFBooleanFalse]',
  ]) {
    assert.equal(backupKeyAccessViolation(allowed), undefined, allowed);
  }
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

// JavaScript trusts only codes the native module can return, so both lists
// must stay the same.
test('native and JavaScript availability codes match', () => {
  const swift = read('ICloudBackupFailure.swift');
  const native = [...swift.matchAll(/^\s*case (\w+)$/gm)].map((match) => match[1]);
  const script = readFileSync('apps/mobile/src/backup/iCloudBackupAvailability.ts', 'utf8');
  const list = script.slice(
    script.indexOf('ICLOUD_BACKUP_AVAILABILITY = ['),
    script.indexOf('] as const'),
  );
  const js = [...list.matchAll(/'(\w+)'/g)].map((match) => match[1]);
  assert.deepEqual(js, ['available', ...native]);
});

// Backup records are read or written only after the account check of the same
// run: every record operation takes a clearance that only `clearAccount` makes.
test('CloudKit record operations require an account clearance', () => {
  const store = read('ICloudBackupStore.swift');
  assert.match(store, /fileprivate init\(accountID: String\)/);
  assert.equal(store.match(/ICloudBackupAccountClearance\(accountID:/g)?.length, 1);
  for (const operation of ['save', 'delete', 'fetch', 'list']) {
    const signature = store.slice(store.indexOf(`func ${operation}(`));
    assert.match(
      signature.slice(0, signature.indexOf('{')),
      /clearance _: ICloudBackupAccountClearance/,
      operation,
    );
  }
  assert.match(store, /func createZone\(policy: ICloudBackupTransferPolicy\)/);
  assert.match(
    store,
    /func clearAccount\(policy: ICloudBackupTransferPolicy, zone: ICloudBackupZoneUse\)[\s\S]*?accountFailure\(\)[\s\S]*?if zone == \.write \{\s*try await createZone\(policy: policy\)/,
  );
  assert.equal(store.match(/try await createZone\(/g)?.length, 1);
});
