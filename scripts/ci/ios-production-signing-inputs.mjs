import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
/** Bind the committed and generated settings actually read by Xcode.
 * Retain byte sensitivity apart from delimited literal checkout paths. */
export function productionSigningInputDigest(root) {
  root = realpathSync(root);
  const files = new Set([
    'pnpm-lock.yaml',
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
    'apps/mobile/ios/OrotMobile.xcodeproj/.spm-injected.json',
    'apps/mobile/ios/OrotMobile.xcworkspace/contents.xcworkspacedata',
    'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
    'apps/mobile/ios/ReactNativeSPM/ReactNativeSPM.xcconfig',
    'apps/mobile/ios/build/generated/autolinking/Package.swift',
    'apps/mobile/ios/build/generated/ios/Package.swift',
    'apps/mobile/ios/build/xcframeworks/Package.swift',
    'apps/mobile/ios/build/xcframeworks/flavored-frameworks.json',
  ]);
  const tracked = execFileSync('git', ['-C', root, 'ls-files', '-z', 'apps/mobile/ios'], {
    encoding: 'utf8',
  }).split('\0');
  for (const file of tracked)
    if (/\.(xcconfig|entitlements|xcscheme|xcsettings)$/.test(file)) files.add(file);
  function inside(path) {
    const actual = realpathSync(resolve(root, path));
    const rel = relative(root, actual);
    if (rel === '..' || rel.startsWith('..' + sep))
      throw new Error('Signing input escapes checkout: ' + path);
    return actual;
  }
  const hash = createHash('sha256');
  const escapedRoot = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const literalPath = new RegExp('(^|[\\s"\'=(:])' + escapedRoot + '(?=$|[/\\s"\';,)])', 'g');
  const normalizeLiteral = (value) => value.replace(literalPath, '$1$$CHECKOUT');
  for (const file of [...files].sort()) {
    const actual = inside(file);
    const input = readFileSync(actual, 'utf8');
    const content = normalizeLiteral(input);
    hash.update(JSON.stringify([file, content]));
  }
  return hash.digest('hex');
}
