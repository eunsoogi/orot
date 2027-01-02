import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

const reactArtifact = 'React.xcframework';
const nativeHeadersArtifact = 'ReactNativeHeaders.xcframework';
const knownHeaders = new Map([
  [
    'React-umbrella.h',
    ['4e519548e22783f7ba44960344a6501a3ec3a41ed36b93f930ebb7043d64400d', 224, 1],
  ],
  [
    'RCTReactTaggedView.h',
    [
      'ca924ad3d3e7388cd30c491e66ec77134d9c7a572f5da3de8379e40f92340af3',
      29,
      21,
      "conflicting nullability specifier on parameter types, 'nonnull' conflicts with existing specifier 'nullable'",
    ],
  ],
  [
    'RCTWebSocketModule.h',
    [
      'a4662c58b9e223196fd865d0b60430c74da83a1ff5edda9770cff25026781ea3',
      23,
      21,
      'pointer is missing a nullability type specifier (_Nonnull, _Nullable, or _Null_unspecified)',
    ],
  ],
  [
    'RCTUIConfiguratorProtocol.h',
    [
      '3384bddac25f0b6b651701e3abc49c339ae3d299f16eb18ef11f84aeec7629df',
      40,
      28,
      "'RCTRootView' is deprecated: This API will be removed along with the legacy architecture.",
    ],
  ],
]);
const warning = /^(.+\/([^/]+\.h)):(\d+):(\d+): warning: (.+)$/;
const umbrella =
  /^umbrella header for module 'React' does not include header '([A-Za-z0-9_+.-]+\.h)'(?: \[-Wincomplete-umbrella\])?$/;
const sha256 = (content) => createHash('sha256').update(content).digest('hex');

/** Only the observed stock header diagnostics are eligible for source and adjacent excerpt proof. */
export function parseReactHeaderWarning(line) {
  const match = warning.exec(line);
  if (!match) return null;
  const [, path, header, lineNumber, columnNumber, message] = match;
  const known = knownHeaders.get(header);
  if (!known || !isAbsolute(path) || +lineNumber !== known[1] || +columnNumber !== known[2])
    return null;
  const [, sourceLine, sourceColumn, exactMessage] = known;
  let omittedHeader;
  if (header === 'React-umbrella.h') {
    omittedHeader = umbrella.exec(message)?.[1];
    if (!omittedHeader) return null;
  } else if (
    message !== exactMessage &&
    !(
      header === 'RCTWebSocketModule.h' &&
      message === `${exactMessage} [-Wnullability-completeness]`
    )
  )
    return null;
  return { path, header, sourceLine, sourceColumn, sourceSHA256: known[0], message, omittedHeader };
}

/** The actual generated header and versioned official SwiftPM cache file must be byte-identical. */
export function verifyOfficialHeaderCopy({
  generatedHeader,
  officialHeader,
  cacheRoot,
  cacheRelative,
  sourceSHA256,
  cacheFlavor,
}) {
  const physicalCacheRoot = realpathSync(cacheRoot);
  const cachePath = realpathSync(officialHeader);
  const candidates = (cacheFlavor ? [cacheFlavor] : ['debug', 'release']).map((flavor) =>
    resolve(physicalCacheRoot, flavor, cacheRelative),
  );
  if (!candidates.includes(cachePath)) return null;
  const source = readFileSync(cachePath);
  const digest = sha256(source);
  if ((sourceSHA256 && digest !== sourceSHA256) || sha256(readFileSync(generatedHeader)) !== digest)
    return null;
  return { source, digest };
}

function stockHeaderPaths({ repositoryRoot, products, slice, header }) {
  const generatedRoot = resolve(repositoryRoot, 'apps/mobile/ios/build/xcframeworks');
  if (header === 'RCTUIConfiguratorProtocol.h') {
    const cacheRelative = `${nativeHeadersArtifact}/${slice}/Headers/React_RCTAppDelegate/${header}`;
    return {
      artifact: nativeHeadersArtifact,
      generatedHeader: resolve(products, 'include/React_RCTAppDelegate', header),
      officialHeader: resolve(generatedRoot, cacheRelative),
      cacheRelative,
    };
  }
  // RN's official stageReactHeadersTarget copies the first canonical Debug React framework slice (flavored-frameworks.js).
  const cacheRelative = `${reactArtifact}/ios-arm64/React.framework/Headers/${header}`;
  return {
    artifact: reactArtifact,
    generatedHeader: resolve(generatedRoot, 'ReactHeadersTarget/include/React', header),
    officialHeader: resolve(generatedRoot, 'debug', cacheRelative),
    cacheRelative,
    cacheFlavor: 'debug',
  };
}

export function verifyReactHeaderOrigin({ repositoryRoot, products, cacheRoot, slice, origin }) {
  const paths = stockHeaderPaths({ repositoryRoot, products, slice, header: origin.header });
  if (resolve(origin.path) !== paths.generatedHeader) return null;
  const verified = verifyOfficialHeaderCopy({
    ...paths,
    cacheRoot,
    sourceSHA256: origin.sourceSHA256,
  });
  if (!verified) return null;
  if (origin.omittedHeader) {
    // The umbrella is from React.framework even if the omitted name also appears in another target.
    const cacheRelative = `${reactArtifact}/ios-arm64/React.framework/Headers/${origin.omittedHeader}`;
    const copiedHeader = resolve(
      repositoryRoot,
      'apps/mobile/ios/build/xcframeworks/ReactHeadersTarget/include/React',
      origin.omittedHeader,
    );
    const stockHeader = resolve(
      repositoryRoot,
      'apps/mobile/ios/build/xcframeworks/debug',
      cacheRelative,
    );
    if (
      verified.source.toString('utf8').includes(origin.omittedHeader) ||
      !verifyOfficialHeaderCopy({
        generatedHeader: copiedHeader,
        officialHeader: stockHeader,
        cacheRoot,
        cacheRelative,
        cacheFlavor: 'debug',
      })
    )
      return null;
  }
  return {
    package: 'react-native@0.89.1',
    artifact: paths.artifact,
    header: origin.header,
    sourceLine: origin.sourceLine,
    sourceColumn: origin.sourceColumn,
    sourceSHA256: verified.digest,
    ...(origin.omittedHeader ? { omittedHeader: origin.omittedHeader } : {}),
  };
}
