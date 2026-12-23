import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, join, normalize } from 'node:path';

const PROJECT_FILE = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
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
const EXECUTABLE = new Set(['.mjs', '.cjs', '.js', '.ts', '.mts', '.sh']);
const RESOLVE_SUFFIXES = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.js',
  '.mjs',
  '.cjs',
  '/index.ts',
  '/index.js',
];
// Runtime imports only: `import type` and `export type` are erased before Node runs a module.
const RELATIVE_IMPORT =
  /(?:\bimport\s*(?!type\b)[^'"();]*?\bfrom\s*|\bexport\s*(?!type\b)[^'"();]*?\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
// Scripts name the repository files they read or run, such as hashed build inputs or a Node entry.
const REPOSITORY_PATH =
  /(?:^|[\s'"`/=(])((?:apps|packages|scripts|vendor)\/[\w@.+-]+(?:\/[\w@.+-]+)*\.[A-Za-z]+)(?=$|[\s'"`)\],;])/gm;
const CODEGEN_SPEC = /^(Native.+|.+NativeComponent)\.(js|jsx|ts|tsx)$/;

const toPosix = (path) => path.replaceAll('\\', '/');
const inside = (path) => !path.startsWith('..') && !path.startsWith('/');

/** Repository files listed as inputs of the app project's script phases, relative to the repository. */
export function scriptPhaseInputs(projectText) {
  const inputs = new Set();
  const projectDir = dirname(dirname(PROJECT_FILE));
  for (const list of projectText.matchAll(/inputPaths = \(([\s\S]*?)\n\s*\);/g)) {
    for (const entry of list[1].matchAll(/"\$\(SRCROOT\)\/([^"]+)"/g)) {
      const path = toPosix(normalize(join(projectDir, entry[1])));
      if (inside(path)) inputs.add(path);
    }
  }
  return inputs;
}

/** Sources directories of local Swift packages linked into the app Xcode project. */
export function localSwiftPackageSourcePrefixes(projectText) {
  const projectDir = dirname(dirname(PROJECT_FILE));
  const prefixes = new Set();
  for (const match of projectText.matchAll(LOCAL_SWIFT_PACKAGE_BLOCK)) {
    const relative = match[1] ?? match[2];
    const resolved = toPosix(normalize(join(projectDir, relative)));
    if (inside(resolved)) prefixes.add(resolved.replace(/\/+$/, '') + '/Sources/');
  }
  return [...prefixes].sort();
}

function codegenSpecsFromPaths(packageText, listSpecs) {
  const directory = JSON.parse(packageText).codegenConfig?.jsSrcsDir;
  if (typeof directory !== 'string' || !directory) return { directory: null, specs: [] };
  const base = toPosix(normalize(join(dirname(MOBILE_PACKAGE), directory)));
  return { directory: base + '/', specs: listSpecs(base) };
}

/** React Native Codegen parses these specs during `pod install` and compiles the generated code. */
export function codegenSpecs(root, packageText) {
  return codegenSpecsFromPaths(packageText, (base) => {
    const specs = [];
    const visit = (relative) => {
      for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
        const path = relative + '/' + entry.name;
        if (entry.isDirectory()) visit(path);
        else if (CODEGEN_SPEC.test(entry.name) && !/\.test\./.test(entry.name)) specs.push(path);
      }
    };
    visit(base);
    return specs;
  });
}

function resolveImportWith(exists, from, specifier) {
  const target = toPosix(normalize(join(dirname(from), specifier)));
  if (!inside(target)) return [];
  const found = RESOLVE_SUFFIXES.map((suffix) => target + suffix).find(
    (path) => exists(path) && extname(path),
  );
  // A deleted or renamed import target stays an input under the importer's spelling.
  return [found ?? target];
}

const SHELL_OR_NODE = new Set(['.sh', '.mjs', '.cjs', '.js']);

function scriptPhaseClosureWith(io, entries) {
  const inputs = new Set();
  const executed = new Set();
  const pending = [...entries].map((path) => [path, SHELL_OR_NODE.has(extname(path))]);
  while (pending.length) {
    const [path, runs] = pending.pop();
    inputs.add(path);
    if (!runs || executed.has(path)) continue;
    executed.add(path);
    if (!EXECUTABLE.has(extname(path)) || !io.exists(path)) continue;
    const text = io.readFile(path);
    for (const match of text.matchAll(RELATIVE_IMPORT))
      for (const target of resolveImportWith(io.exists, path, match[1]))
        pending.push([target, true]);
    const shell = extname(path) === '.sh';
    for (const match of text.matchAll(REPOSITORY_PATH))
      pending.push([match[1], shell && SHELL_OR_NODE.has(extname(match[1]))]);
  }
  return inputs;
}

/**
 * Follow what script phases actually load. A file is either executed (a shell script, or a module
 * that Node runs, including TypeScript that Node imports directly) or only read as data, such as the
 * TypeScript sources the descriptor check transpiles in a sandbox with an explicit require map.
 * Executed files contribute their relative imports (executed) and the repository paths they name
 * (data, or executed when a shell script names them). Visits are tracked per mode, so a file first
 * seen as data and later imported is still followed; every reached path is an input either way.
 */
export function scriptPhaseClosure(root, entries) {
  return scriptPhaseClosureWith(
    {
      exists: (path) => existsSync(join(root, path)),
      readFile: (path) => readFileSync(join(root, path), 'utf8'),
    },
    entries,
  );
}

/** Compute compile inputs from a checked-out commit tree without reading the working copy. */
export function loadCompileInputsFromTree(allPaths, readFile) {
  const pathSet = new Set(allPaths);
  const projectText = readFile(PROJECT_FILE);
  const entries = scriptPhaseInputs(projectText);
  const localSwiftPackageSources = localSwiftPackageSourcePrefixes(projectText);
  const codegen = codegenSpecsFromPaths(readFile(MOBILE_PACKAGE), (base) => {
    const prefix = base + '/';
    return allPaths.filter(
      (path) =>
        path.startsWith(prefix) && CODEGEN_SPEC.test(basename(path)) && !/\.test\./.test(path),
    );
  });
  const scriptInputs = scriptPhaseClosureWith(
    { exists: (path) => pathSet.has(path), readFile },
    entries,
  );
  for (const spec of codegen.specs) scriptInputs.add(spec);
  return { scriptInputs, codegenDirectory: codegen.directory, localSwiftPackageSources };
}

export function loadCompileInputs(root) {
  const projectText = readFileSync(join(root, PROJECT_FILE), 'utf8');
  const entries = scriptPhaseInputs(projectText);
  const localSwiftPackageSources = localSwiftPackageSourcePrefixes(projectText);
  const codegen = codegenSpecs(root, readFileSync(join(root, MOBILE_PACKAGE), 'utf8'));
  const scriptInputs = scriptPhaseClosure(root, entries);
  for (const spec of codegen.specs) scriptInputs.add(spec);
  return { scriptInputs, codegenDirectory: codegen.directory, localSwiftPackageSources };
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

// Native sources and project, vendored native packages, and the CI tools and actions that prepare
// the build. docs/code-quality.md lists why each group is an input.
const NATIVE_PREFIXES = Object.freeze([
  'apps/mobile/ios/',
  'vendor/',
  '.github/actions/',
  'scripts/ci/',
  'scripts/nutrition-reference/',
]);
const NATIVE_FILES = new Set([IOS_COMPILE_WORKFLOW, 'apps/mobile/app.json']);

export function isIosCompileInput(path, inputs) {
  if (NATIVE_FILES.has(path) || isBuildManifest(path) || inputs.scriptInputs.has(path)) return true;
  if (NATIVE_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (inputs.localSwiftPackageSources?.some((prefix) => path.startsWith(prefix))) return true;
  return isCodegenSpec(path, inputs.codegenDirectory);
}
