import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import {
  affectedPaths,
  fullChecksForced,
  isNarrowablePath,
  policyInputsMayChange,
  resolveCheckScopes,
} from '../check-scope.mjs';

const [a, b] = ['a', 'b'].map((letter) => letter.repeat(40));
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
