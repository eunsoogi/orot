import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const repository = 'eunsoogi/orot';
const workflow = '.github/workflows/ios-compile.yml';
const workflowId = 454396073;
const toolchain = '27B52-24B8118-arm64';
const sha = /^[a-f0-9]{40}$/;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const git = (...args) => execFileSync('git', args, { maxBuffer: 16 * 1024 * 1024, timeout: 3000 });

// Compare Git objects, including paths, modes and generated-input sources. Keep unknown files.
export function fingerprint(commit) {
  if (!sha.test(commit)) throw new Error('Invalid commit');
  const entries = git('ls-tree', '-rz', '--full-tree', commit).toString('latin1').split('\0');
  const tree = Buffer.from(
    entries
      .filter((entry) => !/^100644 blob [a-f0-9]{40}\tdocs\/[^\r\n]+\.md$/.test(entry))
      .join('\0'),
    'latin1',
  );
  if (!tree.length) throw new Error('Empty input tree');
  return digest(
    Buffer.concat([Buffer.from('ios-device-v1:Release:iphoneos:' + toolchain + '\0'), tree]),
  );
}

function trusted(run, commit, now) {
  const age = now - Date.parse(run.created_at);
  return (
    run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository &&
    run.event === 'push' &&
    run.head_branch === 'main' &&
    run.head_sha === commit &&
    run.workflow_id === workflowId &&
    run.path === workflow &&
    run.status === 'completed' &&
    run.conclusion === 'success' &&
    age >= 0 &&
    age < 86400000 &&
    [run.id, run.run_attempt].every((n) => Number.isSafeInteger(n) && n > 0)
  );
}

export async function verifyCompile(run, commit, read, now) {
  if (!trusted(run, commit, now)) return false;
  const path = 'runs/' + run.id;
  const { jobs, total_count: count } = await read(path + '/attempts/' + run.run_attempt + '/jobs');
  const builds = jobs.filter((j) => j.name === 'Compile OrotMobile for iOS');
  if (count !== jobs.length || builds.length !== 1) return false;
  const [job] = builds;
  if (
    job.run_id === run.id &&
    job.run_attempt === run.run_attempt &&
    job.head_sha === commit &&
    job.status === 'completed' &&
    job.conclusion === 'skipped'
  )
    return 'skipped';
  if (
    job.run_id !== run.id ||
    job.run_attempt !== run.run_attempt ||
    job.head_sha !== commit ||
    job.status !== 'completed' ||
    job.conclusion !== 'success' ||
    !job.runner_id ||
    !job.labels.includes('xcode-27')
  )
    return false;
  for (const name of ['Compile the app target without signing', 'Verified ' + toolchain]) {
    if (
      !job.steps.some(
        (s) => s.name === name && s.status === 'completed' && s.conclusion === 'success',
      )
    )
      return false;
  }
  const current = await read(path);
  return (
    current.id === run.id &&
    current.run_attempt === run.run_attempt &&
    trusted(current, commit, now)
  );
}

export async function findCompile(env, payload) {
  if (
    env.GITHUB_EVENT_NAME !== 'push' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_RUN_ATTEMPT !== '1' ||
    env.IOS_COMPILE_REUSE !== toolchain ||
    payload?.after !== env.GITHUB_SHA ||
    payload.forced !== false ||
    payload.created !== false ||
    payload.deleted !== false ||
    !sha.test(payload.before) ||
    git('rev-parse', 'HEAD').toString().trim() !== payload.after ||
    git('rev-parse', 'HEAD^1').toString().trim() !== payload.before
  )
    return false;
  const start = Date.now();
  const signal = AbortSignal.timeout(6000);
  async function read(path) {
    const response = await fetch(
      'https://api.github.com/repos/' + repository + '/actions/' + path,
      {
        headers: { Authorization: 'Bearer ' + env.GITHUB_TOKEN },
        signal,
        redirect: 'error',
      },
    );
    if (!response.ok) throw new Error('Actions lookup failed');
    return response.json();
  }
  const key = fingerprint(payload.after);
  console.log('iOS compile fingerprint=' + key);
  const { workflow_runs: runs } = await read(
    'workflows/' + workflowId + '/runs?branch=main&event=push&per_page=30',
  );
  // Only a contiguous first-parent history is eligible. Never cross a failed or pending build.
  const ancestors = git('rev-list', '--first-parent', '--max-count=5', payload.before)
    .toString()
    .trim()
    .split('\n');
  return matchHistory(ancestors, runs, key, read, start);
}

export async function matchHistory(ancestors, runs, key, read, start, compute = fingerprint) {
  for (const commit of ancestors) {
    const matching = runs.filter((r) => r.head_sha === commit);
    if (matching.length !== 1 || !trusted(matching[0], commit, start) || compute(commit) !== key)
      break;
    const [run] = matching;
    const verdict = await verifyCompile(run, commit, read, start);
    if (verdict === 'skipped') continue;
    if (verdict !== true) break;
    console.log(
      'iOS compile hit source=' +
        commit +
        ' run=' +
        run.id +
        ' attempt=' +
        run.run_attempt +
        ' lookup_ms=' +
        (Date.now() - start),
    );
    return true;
  }
  return false;
}
