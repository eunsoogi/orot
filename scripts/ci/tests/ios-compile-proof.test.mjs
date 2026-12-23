import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as proof from '../ios-compile-proof.mjs';
import {
  buildJob,
  commit,
  createRepo,
  gateJob,
  iso,
  makeHistoryRead,
  makeRun,
  miss,
  now,
  repo,
  sameKey,
  steps,
} from './ios-compile-proof-fixtures.mjs';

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
    assert.deepEqual(await proof.findCompile({ ...base, ...env }, payload), miss(reason));
  assert.deepEqual(
    await proof.findCompile(base, { ...payload, forced: true }),
    miss('invalid-push-payload'),
  );
});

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

test('history lookup handles long skip chains and out-of-order deliveries', async () => {
  const shas = Array.from({ length: 13 }, (_, i) => i.toString(16).padStart(40, '0'));
  const realSha = shas[12];
  const realRun = makeRun({ id: 100, head_sha: realSha, updated_at: iso(-1000) });
  const skipped = shas
    .slice(1, 12)
    .map((sha, i) =>
      makeRun({ id: 200 + i, head_sha: sha, run_started_at: iso(-30000), updated_at: iso(-10000) }),
    );
  const { queried, read } = makeHistoryRead(
    [...skipped, realRun],
    new Set(skipped.map((r) => r.id)),
  );
  const hit = await proof.matchHistory(shas, [...skipped, realRun], 'same', read, now, sameKey);
  assert.equal(hit.reuse, true);
  assert.equal(hit.source, realSha);
  assert.equal(queried[0], 'runs/100/attempts/1/jobs?per_page=100');
  const tip = makeRun({ id: 999, head_sha: 'f'.repeat(40), updated_at: iso(0) });
  assert.equal(
    (await proof.matchHistory([realSha], [tip], 'same', read, now, sameKey)).reuse,
    false,
  );
  const broken = async () => {
    throw new Error('unavailable');
  };
  await assert.rejects(
    proof.matchHistory([realSha], [realRun], 'same', broken, now, sameKey),
    /unavailable/,
  );
});

test('history lookup reuses latest verified compile when an older ancestor failed', async () => {
  const [newest, olderFailed] = ['1'.repeat(40), '2'.repeat(40)];
  const runs = [
    makeRun({ id: 401, head_sha: newest, updated_at: iso(-1000) }),
    makeRun({ id: 402, head_sha: olderFailed, conclusion: 'cancelled', updated_at: iso(-5000) }),
  ];
  const { queried, read } = makeHistoryRead(runs);
  const hit = await proof.matchHistory([newest, olderFailed], runs, 'same', read, now, sameKey);
  assert.equal(hit.reuse, true);
  assert.equal(hit.source, newest);
  assert.equal(hit.runId, 401);
  assert.ok(queried.every((p) => p.startsWith('runs/401')));
});

test('history lookup fails closed when the latest completed ancestor failed', async () => {
  const [latestFailed, olderReal] = ['3'.repeat(40), '4'.repeat(40)];
  const runs = [
    makeRun({ id: 501, head_sha: latestFailed, conclusion: 'cancelled' }),
    makeRun({ id: 502, head_sha: olderReal, updated_at: iso(-1000) }),
  ];
  const { queried, read } = makeHistoryRead(runs);
  assert.deepEqual(
    await proof.matchHistory([latestFailed, olderReal], runs, 'same', read, now, sameKey),
    miss('prior-compile-not-successful'),
  );
  assert.equal(queried.length, 0);
});

test('history lookup stops at a failed ancestor and ignores older compiles beyond it', async () => {
  const [newest, failed, oldest] = ['5'.repeat(40), '6'.repeat(40), '7'.repeat(40)];
  const skippedRuns = [
    makeRun({ id: 601, head_sha: newest, run_started_at: iso(-30000), updated_at: iso(-10000) }),
    makeRun({ id: 602, head_sha: failed, conclusion: 'failure' }),
    makeRun({ id: 603, head_sha: oldest, run_started_at: iso(-700000), updated_at: iso(-1000) }),
  ];
  const skipRead = makeHistoryRead(skippedRuns, new Set([601]));
  assert.deepEqual(
    await proof.matchHistory(
      [newest, failed, oldest],
      skippedRuns,
      'same',
      skipRead.read,
      now,
      sameKey,
    ),
    miss('no-verified-real-compile'),
  );
  assert.deepEqual(skipRead.queried, ['runs/601/attempts/1/jobs?per_page=100']);
  const realRead = makeHistoryRead(skippedRuns);
  const hit = await proof.matchHistory(
    [newest, failed, oldest],
    skippedRuns,
    'same',
    realRead.read,
    now,
    sameKey,
  );
  assert.equal(hit.reuse, true);
  assert.equal(hit.source, newest);
  assert.ok(realRead.queried.every((p) => p.startsWith('runs/601')));
});
