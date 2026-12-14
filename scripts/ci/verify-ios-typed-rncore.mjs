import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const sourceDigests = Object.freeze({
  'ReactCommon/react/runtime/ReactInstance.h':
    '570dba8ac8d9465326aaea165933120415d299ebeab860e2b99eb8e562394649',
  'ReactCommon/react/runtime/ReactInstance.cpp':
    '665bb6319e826072bf0af81fdd647ff6ddcf4b81eabf98beed54840152925255',
  'ReactCommon/react/runtime/platform/ios/ReactCommon/RCTInstance.h':
    'a8215297819aa040ec9accb4c7e7e79f39bb5e3325114b51886029d287826b2e',
  'ReactCommon/react/runtime/platform/ios/ReactCommon/RCTHost.h':
    '27c03cb696d9c9d493ee2edb70ee1a8469ccee474d41486476dd3ee9b0eb53b0',
  'ReactCommon/react/runtime/platform/ios/ReactCommon/RCTHost.mm':
    '1b369ff31e7c5093f6bc75e64448d8d51dca949989a222e7f929385a7d86681a',
  'ReactCommon/react/runtime/platform/ios/ReactCommon/RCTInstance.mm':
    '92a0e0902fb74e59496bdc8cec886dde6fe7842a61de08073faa8dea24a89cb6',
});

/** RuntimeApple and RuntimeCore names appear even in the prebuilt facade
 * lock. Explicitly reject those prebuilt dependencies before reading sources. */
export function verifyTypedRNCore(read, lock, version) {
  if (version !== '0.87.1' || /React-Core-prebuilt|rncore-facades/.test(lock)) {
    throw new Error(
      'Typed Graph requires source-built React Native Core 0.87.1',
    );
  }
  if (
    !/^ {2}- React-RuntimeApple \(0\.87\.1\):?$/m.test(lock) ||
    !/^ {2}- React-RuntimeCore \(0\.87\.1\):?$/m.test(lock)
  ) {
    throw new Error(
      'Source-built RuntimeApple and RuntimeCore pods are required',
    );
  }
  for (const [path, digest] of Object.entries(sourceDigests)) {
    if (createHash('sha256').update(read(path)).digest('hex') !== digest) {
      throw new Error(`Unexpected typed RNCore hook source: ${path}`);
    }
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [pods, rn] = process.argv.slice(2);
  if (process.argv.length !== 4 || !isAbsolute(pods) || !isAbsolute(rn)) {
    throw new Error(
      'Expected the Xcode Pods and React Native source directories',
    );
  }
  const lock = readFileSync(join(pods, 'Manifest.lock'), 'utf8');
  const { version } = JSON.parse(
    readFileSync(join(rn, 'package.json'), 'utf8'),
  );
  verifyTypedRNCore(path => readFileSync(join(rn, path)), lock, version);
}
