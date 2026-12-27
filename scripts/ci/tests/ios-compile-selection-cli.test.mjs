import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const SCRIPT_PATH = resolve('scripts/ci/ios-compile-selection.mjs');
const BEFORE_SHA = '1'.repeat(40);
const AFTER_SHA = '2'.repeat(40);

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cleanEnv(extra = {}) {
  return {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: 'eunsoogi/orot',
    GITHUB_RUN_ATTEMPT: '1',
    ...extra,
  };
}

function writePushEvent(dir, before, after) {
  const eventPath = join(dir, 'event.json');
  const outputPath = join(dir, 'output.txt');
  writeFileSync(
    eventPath,
    JSON.stringify({ before, after, forced: false, created: false, deleted: false }),
  );
  writeFileSync(outputPath, '');
  return { eventPath, outputPath };
}

function writeMinimalGitRepo(t) {
  const repoDir = makeTempDir(t, 'ios-compile-cli-repo-');
  const git = (...args) =>
    execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8' }).trim();
  const commitFiles = (files, message) => {
    for (const [relativePath, content] of Object.entries(files)) {
      const target = join(repoDir, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    git('add', '.');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  git('config', 'user.email', 'ci-cli@example.com');
  git('config', 'user.name', 'CI CLI');
  const parentSha = commitFiles(
    {
      'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj': 'inputPaths = (\n);\n',
      'apps/mobile/ios/Podfile.lock': 'PODS: []\n',
      'apps/mobile/package.json': '{}',
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
      'scripts/ci/compile-ios-app.sh': '#!/usr/bin/env bash\n',
      '.github/workflows/ios-compile.yml': 'name: iOS Compile\n',
      'docs/note.md': 'first\n',
    },
    'baseline',
  );
  const headSha = commitFiles({ 'docs/note.md': 'second\n' }, 'docs only');
  return { repoDir, parentSha, headSha };
}

function writeFetchPreload(dir, body) {
  const preloadPath = join(dir, 'mock-fetch.mjs');
  writeFileSync(preloadPath, body);
  return pathToFileURL(preloadPath).href;
}

test('push CLI completes cleanly with fail-closed build when token is absent', (t) => {
  const dir = makeTempDir(t, 'ios-compile-cli-notoken-');
  const { eventPath, outputPath } = writePushEvent(dir, BEFORE_SHA, AFTER_SHA);
  const stdout = execFileSync(process.execPath, [SCRIPT_PATH], {
    encoding: 'utf8',
    env: cleanEnv({
      GITHUB_SHA: AFTER_SHA,
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
    }),
  });
  assert.match(
    stdout,
    /iOS compile selection: event=push compile=true reason=missing-token native=\[\]/,
  );
  assert.equal(readFileSync(outputPath, 'utf8'), 'compile=true\nselection_complete=true\n');
});

test('push CLI fails closed without exit 13 when the Actions API fails', (t) => {
  const { repoDir, parentSha, headSha } = writeMinimalGitRepo(t);
  const dir = makeTempDir(t, 'ios-compile-cli-failapi-');
  const { eventPath, outputPath } = writePushEvent(dir, parentSha, headSha);
  const preload = writeFetchPreload(
    dir,
    'globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });\n',
  );
  const result = spawnSync(process.execPath, ['--import', preload, SCRIPT_PATH], {
    cwd: repoDir,
    encoding: 'utf8',
    env: cleanEnv({
      GITHUB_SHA: headSha,
      GITHUB_TOKEN: 'test-token',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
    }),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /unsettled top-level await/);
  assert.match(result.stdout, /iOS compile decision=build reason=unavailable-compile-proof/);
  assert.match(
    result.stdout,
    /iOS compile selection: event=push compile=true reason=unavailable-compile-proof native=\[\]/,
  );
  assert.equal(readFileSync(outputPath, 'utf8'), 'compile=true\nselection_complete=true\n');
});

test('push CLI reuses a verified prior real compile on identical effective inputs', (t) => {
  const { repoDir, parentSha, headSha } = writeMinimalGitRepo(t);
  const dir = makeTempDir(t, 'ios-compile-cli-hit-');
  const { eventPath, outputPath } = writePushEvent(dir, parentSha, headSha);
  const createdAt = new Date(Date.now() - 120000).toISOString();
  const updatedAt = new Date(Date.now() - 5000).toISOString();
  const preload = writeFetchPreload(
    dir,
    `const repo = { full_name: 'eunsoogi/orot', fork: false };
const run = {
  id: 42, run_number: 42, run_attempt: 1, workflow_id: 454396073,
  path: '.github/workflows/ios-compile.yml', head_sha: ${JSON.stringify(parentSha)},
  head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success',
  created_at: ${JSON.stringify(createdAt)}, run_started_at: ${JSON.stringify(createdAt)},
  updated_at: ${JSON.stringify(updatedAt)}, repository: repo, head_repository: repo,
};
const jobs = [
  {
    run_id: 42, run_attempt: 1, head_sha: run.head_sha, name: 'Compile OrotMobile for iOS',
    status: 'completed', conclusion: 'success', runner_id: 7, labels: ['xcode-27'],
    steps: [
      { name: 'Compile the app target without signing', status: 'completed', conclusion: 'success' },
      { name: 'Verified 27B52-24B8118-arm64', status: 'completed', conclusion: 'success' },
    ],
  },
  {
    run_id: 42, run_attempt: 1, head_sha: run.head_sha, name: 'iOS app compile',
    status: 'completed', conclusion: 'success',
  },
];
globalThis.fetch = async (url) => {
  const text = String(url);
  if (text.includes('/workflows/454396073/runs')) return { ok: true, json: async () => ({ workflow_runs: [run] }) };
  if (text.includes('/runs/42/attempts/1/jobs')) return { ok: true, json: async () => ({ jobs, total_count: 2 }) };
  if (text.endsWith('/runs/42')) return { ok: true, json: async () => run };
  return { ok: false, status: 404, json: async () => ({}) };
};\n`,
  );
  const result = spawnSync(process.execPath, ['--import', preload, SCRIPT_PATH], {
    cwd: repoDir,
    encoding: 'utf8',
    env: cleanEnv({
      GITHUB_SHA: headSha,
      GITHUB_TOKEN: 'test-token',
      GITHUB_RUN_ID: '99',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
    }),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /unsettled top-level await/);
  assert.match(result.stdout, new RegExp('iOS compile decision=reuse source=' + parentSha));
  assert.match(
    result.stdout,
    /iOS compile selection: event=push compile=false reason=verified-real-compile native=\[\]/,
  );
  assert.equal(readFileSync(outputPath, 'utf8'), 'compile=false\nselection_complete=true\n');
});

test('push CLI exits with status 1 when GITHUB_OUTPUT is missing', (t) => {
  const dir = makeTempDir(t, 'ios-compile-cli-noout-');
  const { eventPath } = writePushEvent(dir, BEFORE_SHA, AFTER_SHA);
  const result = spawnSync(process.execPath, [SCRIPT_PATH], {
    encoding: 'utf8',
    env: cleanEnv({ GITHUB_SHA: AFTER_SHA, GITHUB_EVENT_PATH: eventPath }),
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /unsettled top-level await/);
  assert.match(result.stderr, /iOS compile selection failed; the required check must fail safe\./);
});

test('a pull request compiles when the checkout cannot show its inputs', async (t) => {
  // The tools run from a copy that has no Xcode project, so deriving the inputs fails.
  const root = makeTempDir(t, 'ios-compile-inputs-missing-');
  cpSync('scripts/ci', join(root, 'scripts/ci'), { recursive: true });
  const { selectIosCompile } = await import(
    pathToFileURL(join(root, 'scripts/ci/ios-compile-selection.mjs')).href
  );
  const payload = { pull_request: { base: { sha: BEFORE_SHA }, head: { sha: AFTER_SHA } } };
  const runDiff = () => 'M\0docs/guide.md\0';
  assert.deepEqual(selectIosCompile('pull_request', payload, { runDiff }), {
    compile: true,
    reason: 'compile-inputs-unavailable',
    paths: ['docs/guide.md'],
  });
});
