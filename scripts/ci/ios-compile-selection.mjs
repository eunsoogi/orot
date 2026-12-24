import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IOS_COMPILE_CHECK,
  IOS_COMPILE_WORKFLOW,
  isIosCompileInput,
  loadCompileInputs as loadInputs,
} from './ios-compile-inputs.mjs';
import { resolveChangedPaths } from './select-changed-paths.mjs';

export { IOS_COMPILE_CHECK, IOS_COMPILE_WORKFLOW, isIosCompileInput };

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function normalizePath(value) {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value)) return null;
  const path = value.replaceAll('\\', '/').replace(/^\.\//, '');
  return path.startsWith('/') || path.split('/').includes('..') ? null : path;
}

export function loadCompileInputs(root = ROOT) {
  return loadInputs(root);
}

// One process selects for one checkout, so its inputs are derived once.
let rootInputs;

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
    compileInputs = inputs ?? (rootInputs ??= loadCompileInputs());
  } catch {
    return { compile: true, reason: 'compile-inputs-unavailable', paths };
  }
  const matched = paths.filter((path) => isIosCompileInput(path, compileInputs)).sort();
  return matched.length
    ? { compile: true, reason: 'native-inputs-changed', paths: matched }
    : { compile: false, reason: paths.length ? 'no-native-inputs' : 'no-changes', paths: [] };
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME ?? '';
  let payload = null;
  try {
    payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    // Missing event details take the full compile path through an incomplete comparison.
  }
  const selection = selectIosCompile(eventName, payload);
  if (eventName === 'push') {
    try {
      const { findCompile } = await import('./ios-compile-proof.mjs');
      const proof = await findCompile(process.env, payload);
      if (proof.reuse === true) {
        selection.compile = false;
        selection.reason = proof.reason || 'verified-real-compile';
      } else {
        selection.compile = true;
        selection.reason = proof.reason || 'full-push-compile';
      }
    } catch {
      selection.compile = true;
      selection.reason = 'unavailable-compile-proof';
      console.log('iOS compile decision=build reason=unavailable-compile-proof');
    }
  }
  let outputs = {};
  if (eventName === 'pull_request') {
    try {
      const { reusePullRequestCompile } = await import('./ios-compile-pull-request-cli.mjs');
      outputs = await reusePullRequestCompile(process.env, payload, selection);
    } catch {
      console.log('iOS compile decision=build reason=unavailable-compile-proof');
    }
  }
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
  const extra = Object.entries(outputs).map(([name, value]) => name + '=' + value + '\n');
  appendFileSync(
    output,
    'compile=' + selection.compile + '\nselection_complete=true\n' + extra.join(''),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Avoid top-level await so dynamic proof loading can never deadlock module evaluation.
  main().catch(() => {
    process.stderr.write('iOS compile selection failed; the required check must fail safe.\n');
    process.exitCode = 1;
  });
}
