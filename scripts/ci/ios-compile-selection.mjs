import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isBuildManifest,
  isCodegenSpec,
  loadCompileInputs as loadInputs,
} from './ios-compile-inputs.mjs';
import { resolveChangedPaths } from './select-changed-paths.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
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

function normalizePath(value) {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value)) return null;
  const path = value.replaceAll('\\', '/').replace(/^\.\//, '');
  return path.startsWith('/') || path.split('/').includes('..') ? null : path;
}

export function loadCompileInputs(root = ROOT) {
  return loadInputs(root);
}

export function isIosCompileInput(path, inputs) {
  if (NATIVE_FILES.has(path) || isBuildManifest(path) || inputs.scriptInputs.has(path)) return true;
  if (NATIVE_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  return isCodegenSpec(path, inputs.codegenDirectory);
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

// DO NOT MERGE (#3839 AC4 verification only). On the dedicated verification pull request, the
// selection job's 1st and 3rd attempts wait a finite 7 minutes before the normal selection so the
// job's 5-minute limit produces a real timeout or cancellation. Every other run is unaffected.
const AC4_PROBE_SCOPE = Object.freeze({
  GITHUB_REPOSITORY: 'eunsoogi/orot',
  GITHUB_EVENT_NAME: 'pull_request',
  GITHUB_HEAD_REF: 'work/dec15-3839-ac4',
  GITHUB_WORKFLOW: 'iOS Compile',
  GITHUB_JOB: 'selection',
});
export const AC4_PROBE_DELAY_MS = 7 * 60 * 1000;

export function ac4ProbeDelayMs(env) {
  const scoped = Object.entries(AC4_PROBE_SCOPE).every(([name, value]) => env[name] === value);
  return scoped && ['1', '3'].includes(env.GITHUB_RUN_ATTEMPT) ? AC4_PROBE_DELAY_MS : 0;
}

async function main() {
  const delayMs = ac4ProbeDelayMs(process.env);
  if (delayMs) {
    process.stdout.write(
      'AC4 probe: attempt ' + process.env.GITHUB_RUN_ATTEMPT + ' waits ' + delayMs + ' ms\n',
    );
    await new Promise((done) => setTimeout(done, delayMs));
  }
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
    await main();
  } catch {
    process.stderr.write('iOS compile selection failed; the required check must fail safe.\n');
    process.exitCode = 1;
  }
}
