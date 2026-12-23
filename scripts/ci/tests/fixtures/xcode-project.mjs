// A small repository listing with an app target, two test targets and the scheme the compile builds.

export const PROJECT = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
export const SCHEME =
  'apps/mobile/ios/OrotMobile.xcodeproj/xcshareddata/xcschemes/OrotMobile.xcscheme';
const TARGETS = {
  App: 'com.apple.product-type.application',
  UITests: 'com.apple.product-type.bundle.ui-testing',
  UnitTests: 'com.apple.product-type.bundle.unit-test',
};

/** Write a project from `sources`: a path below ios/ and the targets that compile it. */
export function projectText(sources, { settings = '', dependencies = {}, objects = '' } = {}) {
  const files = Object.keys(sources).map((path, index) => ({ path, id: 'F' + index }));
  const phase = (target) =>
    files
      .filter(({ path }) => sources[path].includes(target))
      .map(({ id }) => `B${target}${id} /* in Sources */`);
  return `// !$*UTF8*$!
{ archiveVersion = 1; objectVersion = 54; rootObject = P0 /* Project */; objects = {
  P0 = {isa = PBXProject; mainGroup = G0; projectDirPath = ""; projectRoot = "";
    targets = (${Object.keys(TARGETS).join(', ')}, ); };
  G0 = {isa = PBXGroup; sourceTree = "<group>"; children = (${files.map(({ id }) => id).join(', ')}); };
  ${files.map(({ id, path }) => `${id} = {isa = PBXFileReference; path = "${path}"; sourceTree = "<group>"; };`).join('\n  ')}
  ${Object.entries(TARGETS)
    .map(
      ([target, product]) => `${target} = {isa = PBXNativeTarget; productType = "${product}";
    buildPhases = (S${target}); dependencies = (${dependencies[target] ? 'D' + target : ''}); };
  D${target} = {isa = PBXTargetDependency; target = ${dependencies[target] ?? 'App'}; };
  S${target} = {isa = PBXSourcesBuildPhase; files = (${phase(target).join(', ')}); };
  ${files.map(({ id }) => `B${target}${id} = {isa = PBXBuildFile; fileRef = ${id}; };`).join(' ')}`,
    )
    .join('\n  ')}
  C0 = {isa = XCBuildConfiguration; buildSettings = { NOTE = "${settings}"; }; };
  ${objects}
}; }
`;
}

export function schemeText(running = { App: 'YES', UnitTests: 'NO' }) {
  const entries = Object.entries(running).map(
    ([target, value]) =>
      `<BuildActionEntry buildForTesting = "YES" buildForRunning = "${value}"><BuildableReference BlueprintIdentifier = "${target}"/></BuildActionEntry>`,
  );
  return `<Scheme><BuildAction>${entries.join('')}</BuildAction></Scheme>`;
}

/** List in-memory files the way a commit tree or a checkout is listed. */
export function listing(contents, symlinks = []) {
  return {
    paths: new Set(Object.keys(contents)),
    symlinks: new Set(symlinks),
    readFile(path) {
      if (!Object.hasOwn(contents, path)) throw new Error('Missing file: ' + path);
      return contents[path];
    },
  };
}
