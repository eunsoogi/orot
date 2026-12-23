import { basename, dirname } from 'node:path';
import { isToolInput, toolClosure } from './ci-tool-closure.mjs';
import { checkoutFiles } from './repository-files.mjs';
import { inside, repositoryJoin, scriptPhaseClosure } from './script-closure.mjs';
import { testTargetSources } from './xcode-test-target-sources.mjs';

const PROJECT_FILE = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
// compile-ios-app.sh builds this scheme; its build entries decide which targets that compiles.
const COMPILED_SCHEME =
  'apps/mobile/ios/OrotMobile.xcodeproj/xcshareddata/xcschemes/OrotMobile.xcscheme';
const PODFILE = 'apps/mobile/ios/Podfile';
const MOBILE_PACKAGE = 'apps/mobile/package.json';
const LOCAL_SWIFT_PACKAGE_BLOCK =
  /isa = XCLocalSwiftPackageReference;\s*relativePath = (?:"([^"]+)"|([^;\s]+));/g;

// Dependency, Pods and toolchain manifests change what pnpm, CocoaPods or SwiftPM hand to Xcode,
// so they count wherever they live (workspace packages, vendored packages and the mobile app).
export const BUILD_MANIFEST_NAMES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'Podfile',
  'Podfile.lock',
  'Package.swift',
  'Package.resolved',
  'Gemfile',
  'Gemfile.lock',
  '.npmrc',
  '.nvmrc',
  '.node-version',
  '.ruby-version',
]);
const CODEGEN_SPEC = /^(Native.+|.+NativeComponent)\.(js|jsx|ts|tsx)$/;

/** Repository files listed as inputs of the app project's script phases, relative to the repository. */
export function scriptPhaseInputs(projectText) {
  const inputs = new Set();
  const projectDir = dirname(dirname(PROJECT_FILE));
  for (const list of projectText.matchAll(/inputPaths = \(([\s\S]*?)\n\s*\);/g)) {
    for (const entry of list[1].matchAll(/"\$\(SRCROOT\)\/([^"]+)"/g)) {
      const path = repositoryJoin(projectDir, entry[1]);
      if (inside(path)) inputs.add(path);
    }
  }
  return inputs;
}

/** The shell text of the project's script phases. */
function scriptPhaseCommands(projectText) {
  return [...projectText.matchAll(/\bshellScript = ("(?:[^"\\]|\\[\s\S])*"|\w+);/g)].map(
    ([, text]) => (text.startsWith('"') ? JSON.parse(text) : text),
  );
}

/** Sources directories of local Swift packages linked into the app Xcode project. */
export function localSwiftPackageSourcePrefixes(projectText) {
  const projectDir = dirname(dirname(PROJECT_FILE));
  const prefixes = new Set();
  for (const match of projectText.matchAll(LOCAL_SWIFT_PACKAGE_BLOCK)) {
    const relative = match[1] ?? match[2];
    const resolved = repositoryJoin(projectDir, relative);
    if (inside(resolved)) prefixes.add(resolved.replace(/\/+$/, '') + '/Sources/');
  }
  return [...prefixes].sort();
}

/** React Native Codegen parses these specs during `pod install` and compiles the generated code. */
function codegenInputs(files) {
  const directory = JSON.parse(files.readFile(MOBILE_PACKAGE)).codegenConfig?.jsSrcsDir;
  if (typeof directory !== 'string' || !directory) return { directory: null, specs: [] };
  const prefix = repositoryJoin(dirname(MOBILE_PACKAGE), directory) + '/';
  const specs = [...files.paths].filter(
    (path) => isCodegenSpec(path, prefix) && !/\.test\./.test(path),
  );
  return { directory: prefix, specs };
}

/** Compute compile inputs from a repository listing, either a commit tree or a checkout. */
export function compileInputsFrom(files) {
  const projectText = files.readFile(PROJECT_FILE);
  const phases = scriptPhaseInputs(projectText);
  const codegen = codegenInputs(files);
  const scriptInputs = scriptPhaseClosure(files, phases);
  for (const spec of codegen.specs) scriptInputs.add(spec);
  // The compile job, its actions, the Podfile and the project's script phases start everything else.
  const tools = toolClosure(files, [IOS_COMPILE_WORKFLOW, PODFILE, ...phases], {
    texts: [projectText],
    shellTexts: scriptPhaseCommands(projectText),
  });
  return {
    scriptInputs,
    codegenDirectory: codegen.directory,
    localSwiftPackageSources: localSwiftPackageSourcePrefixes(projectText),
    tools,
    testTargetSources: testTargetSources(files, PROJECT_FILE, COMPILED_SCHEME),
  };
}

export function loadCompileInputs(root) {
  return compileInputsFrom(checkoutFiles(root));
}

export function isCodegenSpec(path, directory) {
  return Boolean(directory && path.startsWith(directory) && CODEGEN_SPEC.test(basename(path)));
}

// Configuration read by the React Native CLI and autolinking (`use_native_modules!` in the Podfile),
// by pnpm install hooks, or by Expo-style module autolinking, in any project or package directory.
const BUILD_CONFIG =
  /^(react-native\.config|\.pnpmfile|app\.config)\.(js|cjs|mjs|ts|cts|mts|json)$/;
const BUILD_CONFIG_NAMES = new Set(['expo-module.config.json', 'Podfile.properties.json']);
// Top-level mobile files that only Jest, ESLint, Prettier, TypeScript or the skipped Metro bundle read.
// Any other file directly in apps/mobile/ is treated as a native build input (fail-safe).
const MOBILE_ROOT_NON_NATIVE = new Set([
  'App.tsx',
  'index.js',
  'jest.config.js',
  'tsconfig.json',
  '.eslintrc.js',
  '.prettierrc.js',
  '.gitignore',
  '.watchmanconfig',
]);

export function isBuildManifest(path) {
  const name = basename(path);
  if (BUILD_MANIFEST_NAMES.has(name) || BUILD_CONFIG_NAMES.has(name)) return true;
  if (BUILD_CONFIG.test(name) || name.endsWith('.podspec')) return true;
  return dirname(path) === 'apps/mobile' && !MOBILE_ROOT_NON_NATIVE.has(name);
}

// Keep workflow identity and input classification here so the CLI selector and proof module
// share one definition without forming a circular ESM dependency.
export const IOS_COMPILE_WORKFLOW = '.github/workflows/ios-compile.yml';
export const IOS_COMPILE_CHECK = 'iOS app compile';

// Native sources and project, vendored native packages and the nutrition database scripts.
// docs/code-quality.md lists why each group is an input.
const IOS_DIRECTORY = 'apps/mobile/ios/';
const NATIVE_PREFIXES = Object.freeze(['vendor/', 'scripts/nutrition-reference/']);
const NATIVE_FILES = new Set([IOS_COMPILE_WORKFLOW, 'apps/mobile/app.json']);

/** Decide one path. Tools count only when the compile job can reach them, and a file under the iOS
 * directory counts unless the project proves that a single test target alone compiles it. When the
 * reachable tools cannot be determined, every path is an input. */
export function isIosCompileInput(path, inputs) {
  if (inputs.tools.unresolved.length) return true;
  if (NATIVE_FILES.has(path) || isBuildManifest(path) || inputs.scriptInputs.has(path)) return true;
  if (NATIVE_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (inputs.localSwiftPackageSources?.some((prefix) => path.startsWith(prefix))) return true;
  if (isToolInput(path, inputs.tools) || isCodegenSpec(path, inputs.codegenDirectory)) return true;
  return path.startsWith(IOS_DIRECTORY) && !inputs.testTargetSources.has(path);
}
