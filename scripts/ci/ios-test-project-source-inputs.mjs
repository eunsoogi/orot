import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve } from 'node:path';
import { projectMetadataDifference } from './ios-test-project-metadata-shape.mjs';

const projectPath = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
const platformSourcePaths = [
  'pnpm-lock.yaml',
  'apps/mobile/package.json',
  'apps/mobile/ios/OrotMobile.xcodeproj/.spm-injected.json',
  'apps/mobile/ios/OrotMobile.xcodeproj/xcshareddata/xcschemes/OrotMobile.xcscheme',
  'apps/mobile/ios/OrotMobile.xcworkspace/contents.xcworkspacedata',
  'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  'apps/mobile/ios/ReactNativeSPM/ReactNativeSPM.xcconfig',
  'apps/mobile/ios/ReactNativeSPM/Scripts/embed-flavored-frameworks.sh',
  'apps/mobile/ios/ReactNativeSPM/Scripts/sync-autolinking.sh',
  'apps/mobile/ios/.gitignore',
];

/** Resolve only ordinary checkout directories and a regular tracked input file. */
function checkoutFilePath(root, path) {
  let current = resolve(root);
  const parts = path.split('/');
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const metadata = lstatSync(current);
    const isFile = index === parts.length - 1;
    if (metadata.isSymbolicLink() || (isFile ? !metadata.isFile() : !metadata.isDirectory()))
      throw new Error(
        'SwiftPM source path must contain only checkout directories and a regular file: ' + path,
      );
  }
  return current;
}

export function projectFilePath(root) {
  return checkoutFilePath(root, projectPath);
}

/** Verify stock SwiftPM setup preserves the committed Xcode project. */
export function verifyEquivalentProjectSerialization(original, current, parseProject) {
  // Deep comparison ignores dictionary key order but keeps arrays ordered because PBX list order can be meaningful.
  const before = parseProject(original);
  const after = parseProject(current);
  if (!isDeepStrictEqual(before, after)) {
    const summary = projectMetadataDifference(before, after);
    throw new Error(`Generated Xcode project metadata changed its meaning (${summary})`);
  }
  if (!Buffer.from(original).equals(Buffer.from(current)))
    throw new Error('SwiftPM setup changed committed Xcode project serialization');
}

function parseOpenStepProject(input) {
  return JSON.parse(
    execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input, encoding: 'utf8' }),
  );
}

export function verifyPlatformSourceInputs(root = process.cwd()) {
  // The stock update is idempotent; do not hide source changes by restoring prior bytes.
  const original = execFileSync('git', ['-C', root, 'show', 'HEAD:' + projectPath]);
  const file = projectFilePath(root);
  const current = readFileSync(file);
  verifyEquivalentProjectSerialization(original, current, parseOpenStepProject);
  for (const path of platformSourcePaths) {
    const committed = execFileSync('git', ['-C', root, 'show', 'HEAD:' + path]);
    if (!committed.equals(readFileSync(checkoutFilePath(root, path))))
      throw new Error('SwiftPM setup changed committed source input: ' + path);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  verifyPlatformSourceInputs();
