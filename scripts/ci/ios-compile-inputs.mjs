import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, join, normalize } from 'node:path';

const PROJECT_FILE = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
const MOBILE_PACKAGE = 'apps/mobile/package.json';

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

/** React Native Codegen parses these specs during `pod install` and compiles the generated code. */
export function codegenSpecs(root, packageText) {
  const directory = JSON.parse(packageText).codegenConfig?.jsSrcsDir;
  if (typeof directory !== 'string' || !directory) return { directory: null, specs: [] };
  const base = toPosix(normalize(join(dirname(MOBILE_PACKAGE), directory)));
  const specs = [];
  const visit = (relative) => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = relative + '/' + entry.name;
      if (entry.isDirectory()) visit(path);
      else if (CODEGEN_SPEC.test(entry.name) && !/\.test\./.test(entry.name)) specs.push(path);
    }
  };
  visit(base);
  return { directory: base + '/', specs };
}

function resolveImport(root, from, specifier) {
  const target = toPosix(normalize(join(dirname(from), specifier)));
  if (!inside(target)) return [];
  const found = RESOLVE_SUFFIXES.map((suffix) => target + suffix).find(
    (path) => existsSync(join(root, path)) && extname(path),
  );
  // A deleted or renamed import target stays an input under the importer's spelling.
  return [found ?? target];
}

/**
 * Follow what script phases actually load: shell entries name Node scripts, and executed modules
 * import further modules. Files only read as data (TypeScript sources parsed by a script) are
 * inputs themselves, but their own imports are not followed because the script never runs them.
 */
export function scriptPhaseClosure(root, entries) {
  const inputs = new Set();
  const pending = [...entries];
  while (pending.length) {
    const path = pending.pop();
    if (inputs.has(path)) continue;
    inputs.add(path);
    const executed = path.startsWith('scripts/') || path.endsWith('.mjs');
    if (!executed || !EXECUTABLE.has(extname(path)) || !existsSync(join(root, path))) continue;
    const text = readFileSync(join(root, path), 'utf8');
    for (const match of text.matchAll(RELATIVE_IMPORT))
      for (const target of resolveImport(root, path, match[1])) pending.push(target);
    for (const match of text.matchAll(REPOSITORY_PATH)) pending.push(match[1]);
  }
  return inputs;
}

/** Follow modules imported by executed modules, including TypeScript that Node imports directly. */
export function loadedModules(root, closure) {
  const pending = [...closure].filter((path) => path.startsWith('scripts/'));
  const loaded = new Set(closure);
  while (pending.length) {
    const path = pending.pop();
    if (!EXECUTABLE.has(extname(path)) || !existsSync(join(root, path))) continue;
    const text = readFileSync(join(root, path), 'utf8');
    for (const match of text.matchAll(RELATIVE_IMPORT))
      for (const target of resolveImport(root, path, match[1]))
        if (!loaded.has(target)) {
          loaded.add(target);
          pending.push(target);
        }
  }
  return loaded;
}

export function loadCompileInputs(root) {
  const entries = scriptPhaseInputs(readFileSync(join(root, PROJECT_FILE), 'utf8'));
  const codegen = codegenSpecs(root, readFileSync(join(root, MOBILE_PACKAGE), 'utf8'));
  const scriptInputs = loadedModules(root, scriptPhaseClosure(root, entries));
  for (const spec of codegen.specs) scriptInputs.add(spec);
  return { scriptInputs, codegenDirectory: codegen.directory };
}

export function isCodegenSpec(path, directory) {
  return Boolean(directory && path.startsWith(directory) && CODEGEN_SPEC.test(basename(path)));
}

export function isBuildManifest(path) {
  return BUILD_MANIFEST_NAMES.has(basename(path)) || path.endsWith('.podspec');
}
