import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const identity = 'sqlcipher.swift';
const version = '4.22.0';
const revision = '356aa093b6b29a66b015f6adb11cf08663504a48';
const manifestSHA = 'dfa83634c802a7c1479ecce41917ff04471f7cef88f3310e14a3a19439a2fdd9';
const archiveChecksum = '6f9bb444b0044ef5d05dd4fdcc85c0b4d4b5ce4ed938d7b6684c6b23fd4d960a';
const binarySHA = '6ff87d1108ff80a315ff9d7ee00845a2f024dbd5bc72d714635785cf80120fdc';
const archiveURL = `https://github.com/sqlcipher/SQLCipher.swift/releases/download/${version}/SQLCipher.xcframework.zip`;
const artifactPath =
  'SourcePackages/artifacts/sqlcipher.swift/SQLCipher/SQLCipher.xcframework/ios-arm64/SQLCipher.framework/SQLCipher';
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function isSQLCipherStripNotice(line) {
  return (
    line.startsWith('warning: not stripping binary because it is signed: ') &&
    line.includes(`/${artifactPath}`)
  );
}

/** Xcode's signed-binary notice and following bitcode_strip command are concatenated. */
export function matchesSQLCipherNotice(line, derived, products, tool) {
  const source = resolve(derived, artifactPath);
  const destination = resolve(products, 'Orot.app/Frameworks/SQLCipher.framework/SQLCipher');
  return (
    line ===
    `warning: not stripping binary because it is signed: ${source}${tool} ${source} -r -o ${destination} (in target 'OrotMobile' from project 'OrotMobile')`
  );
}

/** This is a documented copy notice, only for the exact verified versioned signed vendor binary. */
export function verifySQLCipherNotice(line, { repositoryRoot, derived, products, sdk }) {
  if (sdk !== 'iphoneos' || !isSQLCipherStripNotice(line)) return null;
  const tool = execFileSync('/usr/bin/xcrun', ['--find', 'bitcode_strip'], {
    encoding: 'utf8',
  }).trim();
  if (!matchesSQLCipherNotice(line, derived, products, tool)) return null;
  const lock = JSON.parse(
    readFileSync(
      resolve(
        repositoryRoot,
        'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
      ),
      'utf8',
    ),
  );
  const pin = lock.pins?.find((entry) => entry.identity === identity);
  if (
    pin?.kind !== 'remoteSourceControl' ||
    pin.location !== 'https://github.com/sqlcipher/SQLCipher.swift.git' ||
    pin.state?.version !== version ||
    pin.state?.revision !== revision
  )
    return null;
  const manifest = readFileSync(
    resolve(derived, 'SourcePackages/checkouts/SQLCipher.swift/Package.swift'),
    'utf8',
  );
  if (
    sha256(manifest) !== manifestSHA ||
    !manifest.includes(archiveURL) ||
    !manifest.includes(archiveChecksum)
  )
    return null;
  const source = resolve(derived, artifactPath);
  if (
    realpathSync(source) !== resolve(realpathSync(derived), artifactPath) ||
    sha256(readFileSync(source)) !== binarySHA
  )
    return null;
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', source], { stdio: 'pipe' });
  return {
    package: `SQLCipher.swift@${version}`,
    sourceRevision: revision,
    archiveChecksum,
    binarySHA256: binarySHA,
    notice: 'signed_binary_not_stripped',
  };
}
