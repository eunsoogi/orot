import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import {
  parseReactHeaderWarning,
  verifyOfficialHeaderCopy,
  verifyReactHeaderOrigin,
} from './react-header-warning-disposition.mjs';
import { isSQLCipherStripNotice, verifySQLCipherNotice } from './sqlcipher-warning-disposition.mjs';

const follyHeaders = new Map([
  [
    'Traits.h',
    ['979e55c25247fd0eaef0b10d27a0e5e1514ec5007ad998a4a870d19b7c3bb987', ['207:61', '208:22']],
  ],
  ['Utility.h', ['b5734512cd4c07b0ca52ee921c8a7d217ad3f1035b4f4bdc6ada3e22a6c58d33', ['291:61']]],
  [
    'lang/Exception.h',
    ['4e726a977540a4710f9600c624a5baa826a3f51266de44a61fec7f30249ecbf6', ['773:59']],
  ],
  [
    'Memory.h',
    ['18ea8d30ae495c41811293e4a6718a4631fe700ea2d9dbd5d7643c744422c489', ['106:30', '106:50']],
  ],
  [
    'json/dynamic.h',
    ['0ce5093ebe3657db8dc12401a45826ba71da1f72813469f07a32357683bb2f62', ['385:19', '390:19']],
  ],
  ['Conv.h', ['457d7709d42a47c2ac0a223f06b63b03df0929a60ba0aeb4fe09e30776388181', ['1607:44']]],
]);
const artifactName = 'ReactNativeDependenciesHeaders.xcframework';
const follyWarning =
  /^(.+)\/include\/folly\/(.+):(\d+):(\d+): warning: possible misuse of comma operator here \[-Wcomma\]$/;
const metroResetNotice = ' WARN  the transform cache was reset.';
const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const fileSHA = (path) => sha256(readFileSync(path));

function parseFollyWarning(line) {
  const match = follyWarning.exec(line);
  if (!match) return null;
  const [, products, header, sourceLine, sourceColumn] = match;
  const known = follyHeaders.get(header);
  if (!known || !isAbsolute(products) || !known[1].includes(`${sourceLine}:${sourceColumn}`))
    return null;
  return {
    products,
    header,
    sourceLine: +sourceLine,
    sourceColumn: +sourceColumn,
    sourceSHA256: known[0],
  };
}

export function isNativeExternalWarning(line) {
  return (
    line === metroResetNotice ||
    parseFollyWarning(line) !== null ||
    parseReactHeaderWarning(line) !== null ||
    isSQLCipherStripNotice(line)
  );
}

// The cache path is the official RN SwiftPM CLI's shared, versioned artifact owner.
// A copied DerivedData header is accepted only if both bytes and owner match.
export function verifyFollyArtifact({
  repositoryRoot,
  products,
  cacheRoot,
  slice,
  header,
  sourceSHA256,
}) {
  const relativeHeader = `Headers/folly/${header}`;
  const officialHeader = resolve(
    repositoryRoot,
    'apps/mobile/ios/build/xcframeworks',
    artifactName,
    slice,
    relativeHeader,
  );
  const generatedHeader = resolve(products, 'include/folly', header);
  return (
    verifyOfficialHeaderCopy({
      generatedHeader,
      officialHeader,
      cacheRoot,
      cacheRelative: `${artifactName}/${slice}/${relativeHeader}`,
      sourceSHA256,
    }) !== null
  );
}

function reactNativeManifest(repositoryRoot) {
  return realpathSync(
    createRequire(resolve(repositoryRoot, 'apps/mobile/package.json')).resolve(
      'react-native/package.json',
    ),
  );
}

function isKnownReactNative(manifest) {
  return JSON.parse(readFileSync(manifest, 'utf8')).version === '0.89.1';
}

/** The notice comes from the stock Metro reset event and the stock RN hook's --reset-cache. */
export function verifyMetroResetOrigin(repositoryRoot, bundlePath, mapPath) {
  const rn = reactNativeManifest(repositoryRoot);
  if (
    !isKnownReactNative(rn) ||
    fileSHA(resolve(dirname(rn), 'scripts/react-native-xcode.sh')) !==
      '407d76c81725cbb2c5ff2db6eb892107e6f75105cde5826bae8dda0dc7552560'
  )
    return false;
  const cli = createRequire(rn).resolve('@react-native/community-cli-plugin/package.json');
  const metro = createRequire(cli).resolve('metro/package.json');
  if (
    JSON.parse(readFileSync(metro, 'utf8')).version !== '0.88.2' ||
    fileSHA(resolve(dirname(metro), 'src/lib/TerminalReporter.js')) !==
      'ea7a5341aad00bb9282263b18a7363eeaaf240fbccdc60de383db211f46f4b50'
  )
    return false;
  const bundle = readFileSync(bundlePath, 'utf8');
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  return (
    map.version === 3 && bundle.trimEnd().endsWith(`//# sourceMappingURL=${basename(mapPath)}`)
  );
}

function exactArgument(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0 || args.lastIndexOf(flag) !== index) return null;
  return args[index + 1] ?? null;
}

export function createNativeWarningClassifier({
  repositoryRoot,
  args,
  mapPath,
  reportOrigin = () => {},
}) {
  const derived = exactArgument(args, '-derivedDataPath');
  const configuration = exactArgument(args, '-configuration');
  const sdk = exactArgument(args, '-sdk');
  if (
    !derived ||
    !['Debug', 'Release'].includes(configuration) ||
    !['iphoneos', 'iphonesimulator'].includes(sdk)
  )
    return () => false;
  const derivedRoot = resolve(repositoryRoot, derived);
  const products = resolve(derivedRoot, 'Build/Products', `${configuration}-${sdk}`);
  const slice = sdk === 'iphoneos' ? 'ios-arm64' : 'ios-arm64_x86_64-simulator';
  const cacheRoot = resolve(homedir(), 'Library/Caches/ReactNative/spm-artifacts/0.89.1');
  return (line) => {
    try {
      if (line === metroResetNotice) {
        if (!verifyMetroResetOrigin(repositoryRoot, resolve(products, 'main.jsbundle'), mapPath))
          return false;
        reportOrigin({
          package: 'metro@0.88.2',
          source: 'src/lib/TerminalReporter.js',
          notice: 'transform_cache_reset',
        });
        return true;
      }
      if (isSQLCipherStripNotice(line)) {
        const origin = verifySQLCipherNotice(line, {
          repositoryRoot,
          derived: derivedRoot,
          products,
          sdk,
        });
        if (!origin) return false;
        reportOrigin(origin);
        return true;
      }
      const reactOrigin = parseReactHeaderWarning(line);
      if (reactOrigin) {
        const rn = reactNativeManifest(repositoryRoot);
        if (
          !isKnownReactNative(rn) ||
          fileSHA(resolve(dirname(rn), 'scripts/spm/flavored-frameworks.js')) !==
            '099e567b41827f13d5cf009f33366b6b76837990edb7d8b20b2fd6226ed293db'
        )
          return false;
        const origin = verifyReactHeaderOrigin({
          repositoryRoot,
          products,
          cacheRoot,
          slice,
          origin: reactOrigin,
        });
        if (!origin) return false;
        reportOrigin(origin);
        return true;
      }
      const origin = parseFollyWarning(line);
      if (
        !origin ||
        resolve(origin.products) !== products ||
        !isKnownReactNative(reactNativeManifest(repositoryRoot))
      )
        return false;
      if (!verifyFollyArtifact({ repositoryRoot, products, cacheRoot, slice, ...origin }))
        return false;
      const { header, sourceLine, sourceColumn, sourceSHA256 } = origin;
      reportOrigin({
        package: 'react-native@0.89.1',
        artifact: artifactName,
        header,
        sourceLine,
        sourceColumn,
        sourceSHA256,
      });
      return true;
    } catch {
      // Missing or changed stock artifact, build path, or map must stay blocking.
      return false;
    }
  };
}
