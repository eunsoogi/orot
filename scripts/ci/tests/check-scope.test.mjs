import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import {
  affectedPaths,
  fullChecksForced,
  isNarrowablePath,
  NARROWABLE_CHECKS,
  policyInputsMayChange,
  resolveCheckScopes,
} from '../check-scope.mjs';
import { mainCheckHealth } from '../main-check-health.mjs';

const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(40));
const payload = (ref = 'main') => ({
  repository: { default_branch: 'main' },
  pull_request: { base: { ref, sha: a }, head: { sha: b } },
});
const diff =
  (...records) =>
  () =>
    records.map((record) => record.join('\0') + '\0').join('');
const app = diff(['M', 'apps/mobile/src/App.tsx']);
const healthy = async (names) =>
  Object.fromEntries(names.map((name) => [name, { healthy: true, reason: 'healthy' }]));
const scope = (options) =>
  resolveCheckScopes(['format', 'policy'], {
    eventName: 'pull_request',
    payload: payload(),
    runDiff: app,
    readHealth: healthy,
    ...options,
  });

test('additions, deletions and both sides of renames stay in the affected paths', () => {
  const result = affectedPaths(
    'pull_request',
    payload(),
    diff(
      ['A', 'apps/mobile/src/New.ts'],
      ['D', 'apps/mobile/src/Gone.ts'],
      ['R090', 'packages/eval/src/old.ts', 'packages/eval/src/new.ts'],
    ),
  );
  assert.equal(result.mode, 'affected');
  assert.deepEqual(result.paths, [
    'apps/mobile/src/Gone.ts',
    'apps/mobile/src/New.ts',
    'packages/eval/src/new.ts',
    'packages/eval/src/old.ts',
  ]);
});

test('tools, rule versions, global inputs, configuration and unknown paths need complete runs', () => {
  for (const path of [
    '.github/workflows/code-quality.yml',
    '.github/actions/run-quality-surface/action.yml',
    '.nvmrc',
    '.prettierrc.json',
    '.swiftformat',
    '.clang-format',
    '.gitignore',
    'package.json',
    'pnpm-lock.yaml',
    'packages/eval/package.json',
    'packages/provider-openai/Package.swift',
    'tsconfig.base.json',
    'apps/mobile/tsconfig.json',
    'apps/mobile/jest.config.js',
    'apps/mobile/babel.config.js',
    'apps/mobile/.eslintrc.js',
    'apps/mobile/src/.eslintrc.json',
    'apps/mobile/eslint/eslint-plugin-orot-design/rules/no-raw-spacing.js',
    'apps/mobile/ios/Podfile.lock',
    'scripts/quality/tool-versions.json',
    'scripts/ci/tests/check-loc.test.mjs',
    'vendor/patches/react-native@0.87.1.patch',
    'docs/policy-test-inputs.md',
    'new-top-level/file.ts',
    'apps/../scripts/ci/x.mjs',
  ]) {
    assert.equal(isNarrowablePath(path), false, path);
    // One global input widens a comparison that also has ordinary source changes.
    const result = affectedPaths(
      'pull_request',
      payload(),
      diff(['M', 'apps/mobile/src/App.tsx'], ['D', path]),
    );
    assert.equal(result.mode, 'full', path);
  }
  for (const path of ['apps/mobile/src/App.tsx', 'packages/eval/src/a.ts', 'docs/a.md', 'TEST.md'])
    assert.equal(isNarrowablePath(path), true, path);
});

test('main, daily, manual and unknown events always run complete checks', () => {
  for (const event of ['push', 'schedule', 'workflow_dispatch', '', 'merge_group'])
    assert.equal(affectedPaths(event, payload(), app).mode, 'full', event);
});

test('a stacked, retargeted or unidentified base runs complete checks', () => {
  assert.equal(affectedPaths('pull_request', payload('work/parent'), app).mode, 'full');
  const missing = payload();
  delete missing.repository;
  assert.equal(affectedPaths('pull_request', missing, app).mode, 'full');
});

test('failed, truncated and empty comparisons are never an empty affected scope', () => {
  const failed = () => {
    throw new Error('bad object');
  };
  for (const [runDiff, reason] of [
    [failed, 'comparison-unavailable'],
    [() => 'M\0apps/mobile/src/App.tsx', 'comparison-unavailable'],
    [() => 'R100\0apps/mobile/src/App.tsx\0', 'comparison-unavailable'],
    [() => '', 'no-changed-paths'],
  ])
    assert.deepEqual(affectedPaths('pull_request', payload(), runDiff), {
      mode: 'full',
      reason,
      paths: [],
    });
  assert.equal(affectedPaths('pull_request', null, app).mode, 'full');
});

test('the rollback variable and unknown main results restore complete checks', async () => {
  assert.equal((await scope()).format.mode, 'affected');
  assert.deepEqual((await scope({ force: true })).format, { mode: 'full', reason: 'forced' });
  const unavailable = async () => {
    throw new Error('GitHub API 503');
  };
  assert.equal((await scope({ readHealth: unavailable })).policy.mode, 'full');
  assert.equal((await scope({ readHealth: async () => ({}) })).policy.mode, 'full');
  for (const value of ['true', ' TRUE ', '1', 'on', 'unexpected'])
    assert.equal(fullChecksForced(value), true, value);
  for (const value of [undefined, '', ' ', 'false', 'False'])
    assert.equal(fullChecksForced(value), false, String(value));
});

test('test and helper changes audit declared inputs; application changes wait for the daily run', () => {
  assert.equal(policyInputsMayChange('pull_request', payload(), app), false);
  const helper = diff(['M', 'scripts/ci/check-loc.mjs']);
  assert.equal(policyInputsMayChange('pull_request', payload(), helper), true);
  assert.equal(policyInputsMayChange('push', { before: a, after: b }, app), false);
  assert.equal(policyInputsMayChange('schedule', {}, app), true);
  assert.equal(
    policyInputsMayChange('pull_request', payload(), () => 'M'),
    true,
  );
});

const REPO = 'eunsoogi/orot';
const NAMES = Object.values(NARROWABLE_CHECKS);
const AUDIT = 'Policy test input audit';
/** Build main history from newest to oldest; each entry overrides selected job conclusions. */
function api(history) {
  return async (path) => {
    const id = /runs\/(\d+)\/jobs/.exec(path)?.[1];
    if (id) {
      const { jobs } = history.find((run) => run.id === Number(id));
      return {
        jobs: [...NAMES, AUDIT].map((name, index) => ({
          id: Number(id) * 100 + index,
          name,
          status: 'completed',
          conclusion: jobs[name] ?? 'success',
          completed_at: `2026-12-22T00:${id}:00Z`,
        })),
      };
    }
    if (path.includes('event=schedule')) return { workflow_runs: [] };
    const file = /workflows\/([^/]+)\//.exec(path)[1];
    return {
      workflow_runs: history.map((run) => ({
        id: run.id,
        path: `.github/workflows/${file}`,
        event: 'push',
        status: 'completed',
        head_branch: 'main',
        head_sha: run.sha,
        repository: { full_name: REPO },
        head_repository: { full_name: run.fork ?? REPO },
      })),
    };
  };
}
const health = (history, names = NAMES) =>
  mainCheckHealth(names, {
    env: { GITHUB_REPOSITORY: REPO },
    fetchJson: api(history),
    isAncestor: (older, newer) => older < newer,
  });

test('a failure on main widens only its own check until a later main commit passes it', async () => {
  const failure = { id: 11, sha: b, jobs: { 'Format check': 'failure' } };
  const state = await health([failure, { id: 10, sha: a, jobs: {} }]);
  assert.equal(state['Format check'].reason, 'missed-failure-recovery');
  assert.equal(state['Lint / Swift'].healthy, true);
  // Skipping the check does not heal it, while a passing descendant does.
  const skipped = { id: 12, sha: c, jobs: { 'Format check': 'skipped' } };
  assert.equal((await health([skipped, failure]))['Format check'].healthy, false);
  assert.equal((await health([{ ...skipped, jobs: {} }, failure]))['Format check'].healthy, true);
});

test('cancelled, missing and foreign main results cannot support a narrowed check', async () => {
  const cancelled = { id: 11, sha: b, jobs: { 'Lint / Swift': 'cancelled' } };
  assert.equal((await health([cancelled]))['Lint / Swift'].healthy, false);
  assert.equal((await health([]))['Lint / Swift'].healthy, false);
  assert.equal(
    (await health([{ id: 11, sha: b, jobs: {}, fork: 'other/orot' }]))['Lint / Swift'].healthy,
    false,
  );
  await assert.rejects(mainCheckHealth(NAMES, { env: {} }), /GITHUB_TOKEN/);
});

test('a failed input audit widens the policy tests', async () => {
  const state = await health([{ id: 11, sha: b, jobs: { [AUDIT]: 'failure' } }]);
  assert.equal(state[NARROWABLE_CHECKS.policy].healthy, false);
  assert.match(state[NARROWABLE_CHECKS.policy].reason, /^input-audit-/);
  assert.equal(state['Format check'].healthy, true);
});

test('the ESLint configuration and every local plugin file need complete lint and policy runs', async () => {
  const directory = 'apps/mobile/eslint/eslint-plugin-orot-design';
  const files = readdirSync(new URL(`../../../${directory}/`, import.meta.url), {
    recursive: true,
  });
  const plugin = files.filter((name) => /\.\w+$/.test(name)).map((name) => `${directory}/${name}`);
  for (const folder of ['rules/', 'lib/', 'index.js'])
    assert.ok(
      plugin.some((path) => path.startsWith(`${directory}/${folder}`)),
      folder,
    );
  const checks = ['javascript', 'typescript', 'policy'];
  // Allow lists live in the configuration. A new or deleted rule counts like an edited one.
  for (const path of ['apps/mobile/.eslintrc.js', `${directory}/rules/new-rule.js`, ...plugin])
    for (const status of ['A', 'M', 'D']) {
      const scopes = await resolveCheckScopes(checks, {
        eventName: 'pull_request',
        payload: payload(),
        runDiff: diff(['M', 'apps/mobile/src/App.tsx'], [status, path]),
        readHealth: healthy,
      });
      for (const check of checks) {
        assert.equal(scopes[check].mode, 'full', `${check} ${status} ${path}`);
        assert.match(scopes[check].reason, /^global-input /);
      }
    }
});
