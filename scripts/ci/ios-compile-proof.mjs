import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  IOS_COMPILE_CHECK,
  IOS_COMPILE_WORKFLOW,
  isIosCompileInput,
  loadCompileInputsFromTree,
} from './ios-compile-inputs.mjs';
import { findTrackedLocalModelPath } from './local-model-artifact-policy.mjs';

const REPOSITORY = 'eunsoogi/orot';
const WORKFLOW_ID = 454396073;
const REAL_COMPILE_JOB = 'Compile OrotMobile for iOS';
const MAX_PROOF_AGE_MS = 86400000;
const SHA = /^[a-f0-9]{40}$/;

export const FINGERPRINT_VERSION = 'ios-device-compile-v2';
export const TOOLCHAIN_ID = '27B52-24B8118-arm64';
// Mirrors the pinned device build flags in ios-compile.yml and compile-ios-app.sh.
const DEVICE_FLAGS =
  "-configuration Release|-sdk iphoneos|-destination 'generic/platform=iOS'|CODE_SIGNING_ALLOWED=NO|CODE_SIGNING_REQUIRED=NO|CODE_SIGN_IDENTITY=|SWIFT_OPTIMIZATION_LEVEL=-Onone|SWIFT_COMPILATION_MODE=singlefile|GCC_OPTIMIZATION_LEVEL=0|DEBUG_INFORMATION_FORMAT=dwarf|COMPILER_INDEX_STORE_ENABLE=NO|SKIP_BUNDLING=1".split(
    '|',
  );
export const EXPECTED_TOOLCHAIN = Object.freeze({
  xcodeVersion: '27.2',
  xcodeBuild: '27B52',
  sdk: 'iphoneos',
  sdkBuild: '24B8118',
  arch: 'arm64',
  configuration: 'Release',
  destination: 'generic/platform=iOS',
  developerDir: '/Applications/Xcode_27.2.app/Contents/Developer',
  flags: Object.freeze(DEVICE_FLAGS),
});
const anchorList =
  'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj|apps/mobile/ios/Podfile.lock|pnpm-lock.yaml|scripts/ci/compile-ios-app.sh';
const CORE_ANCHORS = [...anchorList.split('|'), IOS_COMPILE_WORKFLOW];
const REQUIRED_STEPS = ['Compile the app target without signing', 'Verified ' + TOOLCHAIN_ID];
const DISABLED = new Set(['false', '0', 'off', 'disabled']);
const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 32e6, timeout: 5000 });
const safe = (p) => p && !/[\0\r\n]/.test(p) && !p.startsWith('/') && !p.split('/').includes('..');
const ts = (v) => Date.parse(v ?? '') || 0;
const dur = (r) => ts(r.updated_at) - ts(r.run_started_at ?? r.created_at);
const ok = (x) => x?.status === 'completed' && x.conclusion === 'success';
const same = (x, r, c) => x?.run_id === r.id && x.run_attempt === r.run_attempt && x.head_sha === c;
const posInt = (n) => Number.isSafeInteger(n) && n > 0;
const miss = (reason) => ({ reuse: false, reason });

// Default reuse on for main pushes; off flags and unknown pins fail closed to a real build.
export function reusePolicy(value = '') {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v || ['true', '1', TOOLCHAIN_ID].includes(v)) return { enabled: true, reason: 'enabled' };
  const reason = DISABLED.has(v.toLowerCase()) ? 'reuse-disabled' : 'toolchain-pin-mismatch';
  return { enabled: false, reason };
}

function parseTree(output) {
  const seen = new Set();
  return output
    .split('\0')
    .filter(Boolean)
    .map((raw) => {
      const m = /^([0-7]{6}) (blob|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(raw);
      if (!m || seen.has(m[4])) throw new Error('Invalid or duplicate Git tree entry');
      seen.add(m[4]);
      return { raw, path: m[4] };
    });
}

// Hash the commit's complete effective compile inputs and pinned toolchain.
export function fingerprint(commit, { cwd = process.cwd() } = {}) {
  if (!SHA.test(commit)) throw new Error('Invalid commit SHA');
  const entries = parseTree(git(cwd, 'ls-tree', '-rz', '--full-tree', commit));
  const paths = new Set(entries.map((e) => e.path));
  for (const p of CORE_ANCHORS) if (!paths.has(p)) throw new Error('Missing compile input: ' + p);
  const cache = new Map();
  const readBlob = (p) => {
    if (!safe(p)) throw new Error('Unsafe blob path');
    if (!cache.has(p)) cache.set(p, git(cwd, 'show', `${commit}:${p}`));
    return cache.get(p);
  };
  const inputs = loadCompileInputsFromTree([...paths], readBlob);
  const selected = entries
    .filter((e) => isIosCompileInput(e.path, inputs) || findTrackedLocalModelPath([e.path]))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (!selected.length) throw new Error('Empty compile input set');
  const hash = createHash('sha256');
  const hdr = {
    version: FINGERPRINT_VERSION,
    toolchain: EXPECTED_TOOLCHAIN,
    inputCount: selected.length,
  };
  hash.update(JSON.stringify(hdr) + '\0');
  for (const entry of selected) hash.update(entry.raw + '\0');
  return hash.digest('hex');
}

const trustedOrigin = (r) =>
  r?.repository?.full_name === REPOSITORY &&
  r.head_repository?.full_name === REPOSITORY &&
  r.head_repository?.fork !== true &&
  ['push', 'workflow_dispatch'].includes(r.event) &&
  r.head_branch === 'main' &&
  r.workflow_id === WORKFLOW_ID &&
  r.path === IOS_COMPILE_WORKFLOW &&
  posInt(r.id) &&
  posInt(r.run_attempt);

function trustedRun(r, c, now) {
  const age = now - Date.parse(r?.created_at ?? '');
  return (
    trustedOrigin(r) &&
    r.head_sha === c &&
    (!r.head_commit?.id || r.head_commit.id === c) &&
    ok(r) &&
    age >= 0 &&
    age < MAX_PROOF_AGE_MS
  );
}

// Re-verify the original attempt's jobs, real runner steps, required check, and final run state.
export async function verifyCompile(run, commit, read, now) {
  if (!trustedRun(run, commit, now)) return false;
  const p = 'runs/' + run.id;
  const { jobs, total_count: n } = await read(`${p}/attempts/${run.run_attempt}/jobs?per_page=100`);
  if (!Array.isArray(jobs) || n !== jobs.length) return false;
  const byName = (name) => jobs.filter((j) => j.name === name);
  const [builds, checks] = [byName(REAL_COMPILE_JOB), byName(IOS_COMPILE_CHECK)];
  if (builds.length !== 1) return false;
  const [b] = builds;
  if (same(b, run, commit) && b.status === 'completed' && b.conclusion === 'skipped')
    return 'skipped';
  const stepsOk =
    Array.isArray(b.steps) &&
    REQUIRED_STEPS.every((s) => b.steps.some((x) => x.name === s && ok(x)));
  const buildOk =
    same(b, run, commit) &&
    ok(b) &&
    posInt(b.runner_id) &&
    b.labels?.includes('xcode-27') &&
    stepsOk;
  if (!buildOk || checks.length !== 1 || !same(checks[0], run, commit) || !ok(checks[0]))
    return false;
  const cur = await read(p);
  return cur.id === run.id && cur.run_attempt === run.run_attempt && trustedRun(cur, commit, now);
}

// Walk contiguous same-fingerprint ancestors from newest to oldest; skip pending/absent runs and
// stop at a failure boundary so newer successes can still be verified without looking past it.
export async function matchHistory(ancestors, runs, key, read, start, opts = {}) {
  const { compute = fingerprint, currentRunId = null, maxProbes = 5 } = opts;
  const trusted = runs.filter(
    (r) => trustedOrigin(r) && (currentRunId == null || r.id !== currentRunId),
  );
  const candidates = [];
  for (const commit of ancestors) {
    if (!commit || compute(commit) !== key) break;
    const bySha = trusted.filter((r) => r.head_sha === commit);
    bySha.sort(
      (a, b) =>
        ts(b.created_at) - ts(a.created_at) ||
        (b.run_number ?? 0) - (a.run_number ?? 0) ||
        b.id - a.id,
    );
    if (!bySha.length || bySha[0].status !== 'completed') continue;
    if (bySha[0].conclusion !== 'success') {
      if (!candidates.length) return miss('prior-compile-not-successful');
      break;
    }
    if (trustedRun(bySha[0], commit, start)) candidates.push({ commit, run: bySha[0] });
  }
  if (!candidates.length) return miss('no-matching-ancestor-compile');
  // Probe longer runs first so the real Mac compile is verified without walking skipped chains.
  candidates.sort((a, b) => dur(b.run) - dur(a.run) || ts(b.run.created_at) - ts(a.run.created_at));
  for (const { commit, run } of candidates.slice(0, maxProbes)) {
    if ((await verifyCompile(run, commit, read, start)) !== true) continue;
    const { id: runId, run_attempt: attempt, event } = run;
    console.log(
      `iOS compile decision=reuse source=${commit} run=${runId} attempt=${attempt} event=${event} lookup_ms=${Date.now() - start} fingerprint=${key}`,
    );
    return { reuse: true, reason: 'verified-real-compile', source: commit, runId, attempt, event };
  }
  return miss('no-verified-real-compile');
}

function checkEnv(env, payload, cwd) {
  if (env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REF !== 'refs/heads/main')
    return env.GITHUB_EVENT_NAME !== 'push' ? 'non-push-event' : 'non-main-ref';
  if (env.GITHUB_REPOSITORY !== REPOSITORY || env.GITHUB_RUN_ATTEMPT !== '1')
    return env.GITHUB_REPOSITORY !== REPOSITORY ? 'wrong-repository' : 'rerun-attempt';
  const policy = reusePolicy(env.IOS_COMPILE_REUSE);
  if (!policy.enabled) return policy.reason;
  if (!env.GITHUB_TOKEN) return 'missing-token';
  const bad =
    payload?.after !== env.GITHUB_SHA ||
    [payload.forced, payload.created, payload.deleted].some((v) => v !== false) ||
    !SHA.test(payload.before ?? '') ||
    payload.before === payload.after;
  if (bad) return 'invalid-push-payload';
  try {
    if (git(cwd, 'rev-parse', 'HEAD').trim() !== payload.after) return 'git-history-mismatch';
    git(cwd, 'merge-base', '--is-ancestor', payload.before, 'HEAD');
  } catch {
    return 'git-history-mismatch';
  }
  return null;
}

export async function findCompile(env, payload, { cwd = process.cwd() } = {}) {
  const skip = checkEnv(env, payload, cwd);
  if (skip) return miss(skip);
  const start = Date.now();
  const signal = AbortSignal.timeout(8000);
  const read = async (path) => {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + env.GITHUB_TOKEN,
    };
    const res = await fetch(`https://api.github.com/repos/${REPOSITORY}/actions/${path}`, {
      headers,
      signal,
      redirect: 'error',
    });
    if (!res.ok) throw new Error('Actions lookup failed');
    return res.json();
  };
  const key = fingerprint(payload.after, { cwd });
  console.log(
    `iOS compile fingerprint=${key} version=${FINGERPRINT_VERSION} toolchain=${TOOLCHAIN_ID}`,
  );
  const { workflow_runs: runs } = await read(
    `workflows/${WORKFLOW_ID}/runs?branch=main&per_page=100`,
  );
  if (!Array.isArray(runs)) throw new Error('Actions run list invalid');
  const ancestors = git(cwd, 'rev-list', '--first-parent', '--max-count=50', 'HEAD^1')
    .trim()
    .split('\n')
    .filter(Boolean);
  const result = await matchHistory(ancestors, runs, key, read, start, {
    currentRunId: Number(env.GITHUB_RUN_ID) || null,
  });
  if (!result.reuse)
    console.log(
      `iOS compile decision=build reason=${result.reason} lookup_ms=${Date.now() - start} fingerprint=${key}`,
    );
  return result;
}
