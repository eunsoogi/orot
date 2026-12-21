import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import * as proof from '../ios-compile-proof.mjs';

const commit = 'a'.repeat(40);
const now = Date.now();
const repo = { full_name: 'eunsoogi/orot', fork: false };
const ok = { status: 'completed', conclusion: 'success' };
const iso = (ms) => new Date(now + ms).toISOString();
const steps = ['Compile the app target without signing', 'Verified ' + proof.TOOLCHAIN_ID].map(
  (name) => ({ ...ok, name }),
);
const baseMeta = { run_id: 12, run_attempt: 1, head_sha: commit };
const makeRun = (o = {}) => ({
  ...ok,
  id: 12,
  run_number: 12,
  run_attempt: 1,
  workflow_id: 454396073,
  path: '.github/workflows/ios-compile.yml',
  head_sha: commit,
  head_branch: 'main',
  event: 'push',
  created_at: iso(-600000),
  run_started_at: iso(-600000),
  updated_at: iso(-10000),
  repository: repo,
  head_repository: repo,
  ...o,
});
const buildJob = (o = {}) => ({
  ...ok,
  ...baseMeta,
  name: 'Compile OrotMobile for iOS',
  runner_id: 3,
  labels: ['xcode-27'],
  steps,
  ...o,
});
const gateJob = (o = {}) => ({ ...ok, ...baseMeta, name: 'iOS app compile', ...o });
const check = (source = {}, build = {}, current = {}, gate = {}, extra = {}) => {
  const run = makeRun(source);
  const jobs = extra.jobs ?? [buildJob(build), gateJob(gate)];
  const total_count = extra.total_count ?? jobs.length;
  const read = async (p) =>
    p === 'runs/' + run.id ? { ...run, ...current } : { jobs, total_count };
  return proof.verifyCompile(run, commit, read, now);
};

test('toolchain constants match the compile workflow and shell script', () => {
  const wf = readFileSync('.github/workflows/ios-compile.yml', 'utf8');
  const sh = readFileSync('scripts/ci/compile-ios-app.sh', 'utf8');
  const t = proof.EXPECTED_TOOLCHAIN;
  for (const s of [t.developerDir, 'Verified ' + proof.TOOLCHAIN_ID, t.xcodeBuild, t.sdkBuild])
    assert.ok(wf.includes(s), s);
  for (const f of t.flags) assert.ok(sh.includes(f), f);
});

test('reuse policy defaults on and fails closed when disabled or mismatched', () => {
  for (const v of [undefined, '', 'true', '1', proof.TOOLCHAIN_ID])
    assert.deepEqual(proof.reusePolicy(v), { enabled: true, reason: 'enabled' });
  for (const v of ['false', 'FALSE', '0', 'off', 'disabled'])
    assert.deepEqual(proof.reusePolicy(v), { enabled: false, reason: 'reuse-disabled' });
  assert.deepEqual(proof.reusePolicy('other-pin'), {
    enabled: false,
    reason: 'toolchain-pin-mismatch',
  });
});

test('only a verified real compile from the trusted main workflow proves a build', async () => {
  assert.equal(await check(), true);
  assert.equal(await check({ event: 'workflow_dispatch' }), true);
  assert.equal(await check({}, { conclusion: 'skipped' }), 'skipped');
  const rejected = [
    [{ head_repository: { full_name: 'fork/orot', fork: true } }],
    [{ head_repository: { ...repo, fork: true } }],
    [{ head_sha: 'b'.repeat(40) }],
    [{ head_commit: { id: 'b'.repeat(40) } }],
    [{ event: 'pull_request' }],
    [{ head_branch: 'other' }],
    [{ workflow_id: 1 }],
    [{ path: 'other.yml' }],
    [{ created_at: iso(-86400000) }],
    [{ created_at: iso(60000) }],
    [{ conclusion: 'failure' }],
    [{}, { run_attempt: 2 }],
    [{}, { runner_id: null }],
    [{}, { labels: ['ubuntu-24.04'] }],
    [{}, { steps: steps.slice(0, 1) }],
    [{}, { steps: steps.slice(1) }],
    [{}, { conclusion: 'cancelled' }],
    [{}, { conclusion: 'timed_out' }],
    [{}, { conclusion: 'failure' }],
    [{}, {}, {}, { conclusion: 'failure' }],
    [{}, {}, {}, {}, { total_count: 3 }],
    [{}, {}, { run_attempt: 2 }],
    [{}, {}, { status: 'queued' }],
  ];
  for (const args of rejected) assert.equal(await check(...args), false);
});

test('manual runs, releases, reruns, disabled flags, forced pushes and missing tokens never reuse', async () => {
  const base = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: repo.full_name,
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: commit,
    GITHUB_TOKEN: 'token',
  };
  const payload = {
    after: commit,
    before: 'b'.repeat(40),
    forced: false,
    created: false,
    deleted: false,
  };
  for (const [env, reason] of [
    [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, 'non-push-event'],
    [{ GITHUB_REF: 'refs/tags/release' }, 'non-main-ref'],
    [{ GITHUB_RUN_ATTEMPT: '2' }, 'rerun-attempt'],
    [{ IOS_COMPILE_REUSE: 'false' }, 'reuse-disabled'],
    [{ IOS_COMPILE_REUSE: 'wrong-pin' }, 'toolchain-pin-mismatch'],
    [{ GITHUB_TOKEN: '' }, 'missing-token'],
  ])
    assert.deepEqual(await proof.findCompile({ ...base, ...env }, payload), {
      reuse: false,
      reason,
    });
  assert.deepEqual(await proof.findCompile(base, { ...payload, forced: true }), {
    reuse: false,
    reason: 'invalid-push-payload',
  });
});

function createRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'ios-proof-repo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
  const put = (files) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), text);
    }
    git('add', '.');
    git('commit', '-qm', 'update');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'user.name', 'CI');
  const pbx =
    'isa = XCLocalSwiftPackageReference;\nrelativePath = "../../../packages/provider-openai";\n' +
    'inputPaths = (\n\t"$(SRCROOT)/../../../scripts/phase/run.sh",\n);\n';
  const initial = put({
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj': pbx,
    'apps/mobile/ios/Podfile.lock': 'PODS: []\n',
    'apps/mobile/ios/OrotMobile/Preview.swift': 'func render() -> Int { 1 }\n',
    'apps/mobile/package.json': JSON.stringify({ codegenConfig: { jsSrcsDir: 'src/calendar' } }),
    'apps/mobile/src/calendar/NativeWidget.ts': 'export const spec = 1;\n',
    'apps/mobile/src/ui/Screen.tsx': 'export const screen = 1;\n',
    'packages/provider-openai/Sources/OpenAIProvider/Types.swift': 'struct S {}\n',
    'scripts/phase/run.sh': 'exec node "$root/scripts/phase/entry.mjs"\n',
    'scripts/phase/entry.mjs': "import { x } from '../../apps/mobile/src/shared/dep.ts';\n",
    'apps/mobile/src/shared/dep.ts': 'export const x = 1;\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'scripts/ci/compile-ios-app.sh': '#!/usr/bin/env bash\n',
    '.github/workflows/ios-compile.yml': 'name: iOS Compile\n',
    'docs/notes.md': 'initial\n',
  });
  return { root, put, initial };
}

test('fingerprint ignores non-native changes and invalidates on every native or model input', (t) => {
  const { root, put, initial } = createRepo(t);
  const baseKey = proof.fingerprint(initial, { cwd: root });
  const noop = put({
    'apps/mobile/src/ui/Screen.tsx': 'export const screen = 2;\n',
    'docs/notes.md': 'next\n',
  });
  assert.equal(proof.fingerprint(noop, { cwd: root }), baseKey);
  assert.throws(() => proof.fingerprint('HEAD', { cwd: root }));
  const bad = [
    [
      'apps/mobile/ios/OrotMobile/Preview.swift',
      'let v = prepare(["p"]) { id in guard !id.isEmpty else { return nil }; return ["id": id] }\n',
    ],
    ['packages/provider-openai/Sources/OpenAIProvider/Types.swift', 'struct S { let n = 1 }\n'],
    ['apps/mobile/src/shared/dep.ts', 'export const x = 2;\n'],
    ['apps/mobile/src/calendar/NativeWidget.ts', 'export const spec = 2;\n'],
    ['pnpm-lock.yaml', 'lockfileVersion: 9.1\n'],
    ['.github/workflows/ios-compile.yml', 'name: iOS Compile v2\n'],
    ['weights/local.gguf', 'fake'],
  ];
  for (const [p, text] of bad)
    assert.notEqual(proof.fingerprint(put({ [p]: text }), { cwd: root }), baseKey, p);
});

test('history lookup handles long skip chains, out-of-order deliveries and failed ancestors', async () => {
  const shas = Array.from({ length: 13 }, (_, i) => i.toString(16).padStart(40, '0'));
  const realSha = shas[12];
  const realRun = makeRun({ id: 100, head_sha: realSha, updated_at: iso(-1000) });
  const skipped = shas
    .slice(1, 12)
    .map((sha, i) =>
      makeRun({ id: 200 + i, head_sha: sha, run_started_at: iso(-30000), updated_at: iso(-10000) }),
    );
  const queried = [];
  const read = async (p) => {
    queried.push(p);
    const id = Number(p.split('/')[1]);
    if (!p.includes('/jobs')) return id === 100 ? realRun : skipped.find((r) => r.id === id);
    const sha = id === 100 ? realSha : skipped.find((r) => r.id === id).head_sha;
    const conclusion = id === 100 ? 'success' : 'skipped';
    return {
      jobs: [
        buildJob({ run_id: id, head_sha: sha, conclusion }),
        gateJob({ run_id: id, head_sha: sha }),
      ],
      total_count: 2,
    };
  };
  const same = { compute: () => 'same' };
  const hit = await proof.matchHistory(shas, [...skipped, realRun], 'same', read, now, same);
  assert.equal(hit.reuse, true);
  assert.equal(hit.source, realSha);
  assert.equal(queried[0], 'runs/100/attempts/1/jobs?per_page=100');
  const tip = makeRun({ id: 999, head_sha: 'f'.repeat(40), updated_at: iso(0) });
  assert.equal((await proof.matchHistory([realSha], [tip], 'same', read, now, same)).reuse, false);
  const failed = makeRun({ id: 300, head_sha: shas[0], conclusion: 'cancelled' });
  assert.deepEqual(await proof.matchHistory(shas, [failed, realRun], 'same', read, now, same), {
    reuse: false,
    reason: 'prior-compile-not-successful',
  });
  const broken = async () => {
    throw new Error('unavailable');
  };
  await assert.rejects(
    proof.matchHistory([realSha], [realRun], 'same', broken, now, same),
    /unavailable/,
  );
});
