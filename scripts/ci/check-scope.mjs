import { appendFileSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordedDiff } from './change-record.mjs';
import { mainCheckHealth } from './main-check-health.mjs';
import { resolveChangedPaths } from './select-changed-paths.mjs';

// Only these checks judge every file on its own, so untouched files keep their last result.
// ShellCheck follows sourced files and actionlint reads called workflows; both stay complete.
export const NARROWABLE_CHECKS = Object.freeze({
  format: 'Format check',
  javascript: 'Lint / JavaScript',
  typescript: 'Lint / TypeScript',
  swift: 'Lint / Swift',
  'objective-c': 'Lint / Objective-C',
  policy: 'CI, release, and quality gate tests',
});

// Dependency, tool and rule files change results for files outside the diff at any depth.
const GLOBAL_BASENAMES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'Podfile',
  'Podfile.lock',
  'Gemfile',
  'Gemfile.lock',
  'Package.swift',
  'Package.resolved',
  'babel.config.js',
  'metro.config.js',
]);
const GLOBAL_PATHS = [
  'apps/mobile/eslint/',
  'docs/duplication-baseline.md',
  'docs/policy-test-inputs.md',
];

/** Accept only known source trees; tools, scripts, CI, dotfiles and unknown paths need full runs. */
export function isNarrowablePath(path) {
  if (typeof path !== 'string' || /[\0\r\n\\]/.test(path) || path.split('/').includes('..'))
    return false;
  const name = basename(path);
  if (
    GLOBAL_BASENAMES.has(name) ||
    /^(?:\.|tsconfig|jest\.config)/.test(name) ||
    path.split('/').some((segment) => segment.startsWith('.')) ||
    GLOBAL_PATHS.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry))
  )
    return false;
  return /^(?:apps|packages|docs)\/./.test(path) || /^[^/]+\.md$/.test(path);
}

/** Read the event's changed paths, refusing anything a narrowed check could misread as empty. */
export function affectedPaths(eventName, payload, runDiff = recordedDiff) {
  const full = (reason) => ({ mode: 'full', reason, paths: [] });
  // Main, daily and manual runs are the complete evidence that narrowed pull requests rely on.
  if (eventName !== 'pull_request') return full(`complete-${eventName || 'unknown'}-validation`);
  const temporary = 'work/dec22-4279-measure-base';
  const defaultBranch = payload?.pull_request?.base?.ref === temporary ? temporary : payload?.repository?.default_branch;
  // A stacked parent can close without merging, which leaves its unchecked commits in this diff.
  if (!defaultBranch || payload?.pull_request?.base?.ref !== defaultBranch)
    return full('base-is-not-default-branch');
  const comparison = resolveChangedPaths(eventName, payload, runDiff);
  if (!comparison.complete || comparison.forceAll) return full(comparison.reason);
  if (!comparison.paths.length) return full('no-changed-paths');
  const global = comparison.paths.find((path) => !isNarrowablePath(path));
  if (global !== undefined) return full(`global-input ${JSON.stringify(global)}`);
  return {
    mode: 'affected',
    reason: 'changed-paths',
    paths: [...new Set(comparison.paths)].sort(),
  };
}

/** Audit declared inputs whenever a test or helper changed, and in every complete daily run. */
export function policyInputsMayChange(eventName, payload, runDiff = recordedDiff) {
  if (!['pull_request', 'push'].includes(eventName)) return true;
  const { complete, forceAll, paths } = resolveChangedPaths(eventName, payload, runDiff);
  return (
    !complete ||
    forceAll ||
    paths.some((path) => path.startsWith('scripts/') || path === 'docs/policy-test-inputs.md')
  );
}

/** Repository variable that restores complete checks on every event without a code change. */
export function fullChecksForced(value) {
  return !['', 'false'].includes(
    String(value ?? '')
      .trim()
      .toLowerCase(),
  );
}

/** Decide each check separately so one missed failure widens only the check that missed it. */
export async function resolveCheckScopes(
  checks,
  { eventName, payload, force = false, runDiff = recordedDiff, readHealth = mainCheckHealth },
) {
  const all = (reason) =>
    Object.fromEntries(checks.map((check) => [check, { mode: 'full', reason }]));
  if (force) return all('forced');
  const affected = affectedPaths(eventName, payload, runDiff);
  if (affected.mode !== 'affected') return all(affected.reason);
  let health;
  try {
    health = await readHealth(checks.map((check) => NARROWABLE_CHECKS[check]));
  } catch {
    return all('main-results-unavailable');
  }
  return Object.fromEntries(
    checks.map((check) => {
      const state = health?.[NARROWABLE_CHECKS[check]];
      return [
        check,
        state?.healthy === true
          ? { mode: 'affected', reason: affected.reason }
          : { mode: 'full', reason: state?.reason || 'main-results-unavailable' },
      ];
    }),
  );
}

export function readEventPayload(env = process.env) {
  try {
    return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    // Missing event details take the complete path.
    return null;
  }
}

async function main() {
  const checks = process.argv.slice(2);
  if (!checks.length || checks.some((check) => !Object.hasOwn(NARROWABLE_CHECKS, check)))
    throw new Error(`Name one or more of: ${Object.keys(NARROWABLE_CHECKS).join(', ')}`);
  const eventName = process.env.GITHUB_EVENT_NAME ?? '';
  const payload = readEventPayload();
  const scopes = await resolveCheckScopes(checks, {
    eventName,
    payload,
    force: fullChecksForced(process.env.OROT_FULL_QUALITY_CHECKS),
  });
  const lines = checks.map(
    (check) => `${NARROWABLE_CHECKS[check]}: ${scopes[check].mode} (${scopes[check].reason})`,
  );
  process.stdout.write(lines.join('\n') + '\n');
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      ['## Check scope', '', ...lines.map((line) => `- ${line}`), ''].join('\n'),
    );
  const affected = checks.filter((check) => scopes[check].mode === 'affected');
  // Delimiters let workflow expressions match one whole check name.
  const outputs = [`affected_checks=,${affected.join(',')},`];
  if (checks.includes('policy'))
    outputs.push(`input_audit=${policyInputsMayChange(eventName, payload)}`);
  appendFileSync(process.env.GITHUB_OUTPUT, outputs.join('\n') + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`Check scope failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
