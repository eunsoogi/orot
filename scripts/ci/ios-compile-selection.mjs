import { appendFileSync, readFileSync } from 'node:fs';
import { basename, dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveChangedPaths } from './select-changed-paths.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const IOS_COMPILE_WORKFLOW = '.github/workflows/ios-compile.yml';
export const IOS_COMPILE_CHECK = 'iOS app compile';
const PROJECT_FILE = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
const MOBILE_PACKAGE = 'apps/mobile/package.json';

// Native sources, the Xcode project, Pods and everything that installs or patches them.
const NATIVE_PREFIXES = Object.freeze([
  'apps/mobile/ios/',
  'vendor/',
  '.github/actions/',
  'scripts/ci/',
  'scripts/nutrition-reference/',
]);
const NATIVE_FILES = new Set([
  IOS_COMPILE_WORKFLOW,
  MOBILE_PACKAGE,
  'apps/mobile/app.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.nvmrc',
  '.node-version',
  '.ruby-version',
]);
const CODEGEN_SPEC = /^(Native\w+|\w*NativeComponent)\.(js|jsx|ts|tsx)$/;

function normalizePath(value) {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value)) return null;
  const path = value.replaceAll('\\', '/').replace(/^\.\//, '');
  return path.startsWith('/') || path.split('/').includes('..') ? null : path;
}

/** Repository files read by the app target's own script phases, such as generated descriptor checks. */
export function scriptPhaseInputs(projectText) {
  const inputs = new Set();
  const projectDir = dirname(dirname(PROJECT_FILE));
  for (const list of projectText.matchAll(/inputPaths = \(([\s\S]*?)\n\s*\);/g)) {
    for (const entry of list[1].matchAll(/"\$\(SRCROOT\)\/([^"]+)"/g)) {
      const path = normalize(join(projectDir, entry[1])).replaceAll('\\', '/');
      if (!path.startsWith('..')) inputs.add(path);
    }
  }
  return inputs;
}

/** React Native Codegen turns these JavaScript specs into Objective-C++ compiled into the app. */
export function codegenSourceDirectory(packageText) {
  const directory = JSON.parse(packageText).codegenConfig?.jsSrcsDir;
  if (typeof directory !== 'string' || !directory) return null;
  return join(dirname(MOBILE_PACKAGE), directory).replaceAll('\\', '/') + '/';
}

export function loadCompileInputs(root = ROOT) {
  return {
    scriptInputs: scriptPhaseInputs(readFileSync(join(root, PROJECT_FILE), 'utf8')),
    codegenDirectory: codegenSourceDirectory(readFileSync(join(root, MOBILE_PACKAGE), 'utf8')),
  };
}

export function isIosCompileInput(path, inputs) {
  if (NATIVE_FILES.has(path) || inputs.scriptInputs.has(path)) return true;
  if (NATIVE_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (basename(path) === 'Gemfile' || basename(path) === 'Gemfile.lock') return true;
  return Boolean(
    inputs.codegenDirectory &&
    path.startsWith(inputs.codegenDirectory) &&
    CODEGEN_SPEC.test(basename(path)),
  );
}

/** Pull requests compile only for native inputs; main, manual and unknown comparisons always compile. */
export function selectIosCompile(eventName, payload, { runDiff, inputs } = {}) {
  if (eventName === 'push' || eventName === 'workflow_dispatch') {
    return { compile: true, reason: 'full-' + (eventName || 'unknown') + '-compile', paths: [] };
  }
  const comparison = runDiff
    ? resolveChangedPaths(eventName, payload, runDiff)
    : resolveChangedPaths(eventName, payload);
  if (!comparison.complete || comparison.forceAll) {
    return { compile: true, reason: comparison.reason, paths: [] };
  }
  if (comparison.metadataOnlyEdit) return { compile: false, reason: comparison.reason, paths: [] };
  const paths = comparison.paths.map(normalizePath);
  if (paths.some((path) => !path)) return { compile: true, reason: 'invalid-path', paths: [] };
  let compileInputs;
  try {
    compileInputs = inputs ?? loadCompileInputs();
  } catch {
    return { compile: true, reason: 'compile-inputs-unavailable', paths };
  }
  const matched = paths.filter((path) => isIosCompileInput(path, compileInputs)).sort();
  return matched.length
    ? { compile: true, reason: 'native-inputs-changed', paths: matched }
    : { compile: false, reason: paths.length ? 'no-native-inputs' : 'no-changes', paths: [] };
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME ?? '';
  let payload = null;
  try {
    payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    // Missing event details take the full compile path through an incomplete comparison.
  }
  const selection = selectIosCompile(eventName, payload);
  process.stdout.write(
    'iOS compile selection: event=' +
      (eventName || 'unknown') +
      ' compile=' +
      selection.compile +
      ' reason=' +
      selection.reason +
      ' native=' +
      JSON.stringify(selection.paths) +
      '\n',
  );
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error('GITHUB_OUTPUT is required');
  appendFileSync(output, 'compile=' + selection.compile + '\nselection_complete=true\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch {
    process.stderr.write('iOS compile selection failed; the required check must fail safe.\n');
    process.exitCode = 1;
  }
}
