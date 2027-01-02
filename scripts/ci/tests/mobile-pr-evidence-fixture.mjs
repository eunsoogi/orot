/**
 * Shared synthetic fixtures and mock GitHub API harness for mobile PR evidence provenance tests.
 */
import { createPrAttemptReader } from '../mobile-pr-miss-provenance.mjs';
import {
  compareShadowWithAuthoritative as compare,
  mergeAuthoritativeShardResults as mergeShards,
} from '../mobile-shadow-compare.mjs';

export const REPO = 'owner/repo';
export const [REPO_ID, FORK_ID] = [1001, 2002];
export const [HEAD, BASE, MOVED_HEAD, MOVED_BASE, MERGE] = ['a', 'b', 'c', 'd', 'e'].map((c) =>
  c.repeat(40),
);
export const SELECTOR = 'f'.repeat(64);
export const TESTS = Array.from({ length: 5 }, (_, i) => `apps/mobile/src/sample${i + 1}.test.ts`);
export const ANCHOR = {
  report: 'https://github.com/eunsoogi/orot/issues/1#issuecomment-1',
  selectorVersion: SELECTOR,
  startedAt: '2026-12-22T13:17:40Z',
  reviewedThrough: '2026-12-29T03:31:56Z',
};

export const ts = (m, s = 0) =>
  `2026-12-30T10:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}Z`;

export const makeRun = (overrides = {}) => ({
  id: 9001,
  event: 'pull_request',
  path: '.github/workflows/unit-test.yml',
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  head_sha: HEAD,
  head_branch: 'feature/sample',
  created_at: ts(0),
  updated_at: ts(20),
  repository: { id: REPO_ID, full_name: REPO },
  head_repository: { id: REPO_ID, full_name: REPO, fork: false },
  pull_requests: [],
  ...overrides,
});

export const makeJob = (id, name, attempt, overrides = {}) => ({
  id,
  run_id: 9001,
  head_sha: HEAD,
  name,
  run_attempt: attempt,
  status: 'completed',
  conclusion: 'success',
  started_at: ts(1),
  completed_at: ts(10),
  runner_id: 500 + (id % 100),
  ...overrides,
});

export const makePlan = (mode = 'full') => ({
  schemaVersion: 1,
  mode,
  revision: MERGE,
  counts: mode === 'full' ? { run: 5, skip: 0 } : { run: 1, skip: 4 },
  tests: Object.fromEntries(
    TESTS.map((path, i) => [
      path,
      mode === 'full' || i === 0
        ? { action: 'run', reason: 'changed' }
        : { action: 'skip', reason: 'not-affected' },
    ]),
  ),
});

export const makeShadow = () => ({
  schemaVersion: 1,
  selectorVersion: SELECTOR,
  mode: 'shadow-selected',
  baseSha: BASE,
  headSha: HEAD,
  mapCommitSha: BASE,
  diffBaseSha: BASE,
  diffHeadSha: MERGE,
  complete: true,
  fullTestingRequired: true,
  totalTests: 5,
  selectedCount: 1,
  selectedTests: [TESTS[0]],
});

export const makeShard = (i, failed = false) => ({
  complete: true,
  totalSuites: 1,
  passedTests: failed ? [] : [TESTS[i]],
  failedTests: failed ? [TESTS[i]] : [],
  durationMs: 100,
});

const artifactMeta = (run, name) => ({
  id: name.length + 100,
  name,
  expired: false,
  workflow_run: {
    id: run.id,
    repository_id: REPO_ID,
    head_repository_id: REPO_ID,
    head_sha: run.head_sha,
    head_branch: run.head_branch,
  },
});

export const baseJobs = (attempt, overrides = {}) => [
  makeJob(10, 'Select Unit Test scope', attempt, { runner_id: 10, ...overrides.select }),
  ...TESTS.map((_, i) =>
    makeJob(20 + i, `mobile_shard_${i + 1} / mobile-${i + 1}`, attempt, {
      runner_id: 20 + i,
      ...overrides.shards?.[i],
    }),
  ),
  makeJob(30, 'mobile_shadow_pilot / Mobile shadow selection pilot', attempt, {
    runner_id: 30,
    ...overrides.shadow,
  }),
];

export const inheritJobs = (prev, attempt, extra = {}) =>
  prev.map((j) => ({ ...j, id: j.id + 1000 * attempt, run_attempt: attempt, ...extra[j.name] }));

export const samePull = (number, headSha = MOVED_HEAD, baseSha = MOVED_BASE) => ({
  number,
  head: { sha: headSha, repo: { id: REPO_ID } },
  base: { sha: baseSha, repo: { id: REPO_ID } },
});

export function createHarness({
  run,
  jobsByAttempt,
  artifacts,
  parents = [BASE, HEAD],
  pulls = {},
  commitPulls = [],
}) {
  const requests = [];
  const readJson = async (path) => {
    requests.push(path);
    const jobsMatch = path.match(/\/attempts\/(\d+)\/jobs\?/);
    if (jobsMatch) {
      const jobs = jobsByAttempt[Number(jobsMatch[1])] ?? [];
      return { total_count: jobs.length, jobs };
    }
    const artMatch = path.match(/\/artifacts\?name=([^&]+)/);
    if (artMatch) {
      const name = decodeURIComponent(artMatch[1]);
      const found = Object.hasOwn(artifacts, name) ? [artifactMeta(run, name)] : [];
      return { total_count: found.length, artifacts: found };
    }
    if (path === `repos/${REPO}/git/commits/${MERGE}`)
      return { sha: MERGE, parents: parents.map((sha) => ({ sha })) };
    if (path === `repos/${REPO}/commits/${HEAD}/pulls`) return commitPulls;
    const pullMatch = path.match(/^repos\/owner\/repo\/pulls\/([^/]+)$/);
    if (pullMatch && Object.hasOwn(pulls, pullMatch[1])) return pulls[pullMatch[1]];
    throw new Error(`unexpected request: ${path}`);
  };
  const download = async (_runId, name, file) => artifacts[name][file];
  return { reader: createPrAttemptReader({ repository: REPO, readJson, download }), requests };
}

export function completedArtifacts(runId, prNumber = 71) {
  const shadow = makeShadow();
  const shards = TESTS.map((_, i) => makeShard(i, i === 4));
  const comparison = compare({
    shadowPlan: shadow,
    authoritativeResult: mergeShards(shards, 5),
    prNumber,
    headSha: HEAD,
  });
  return {
    [`ci-mobile-plan-${runId}-1`]: { 'plan.json': makePlan('full') },
    [`ci-mobile-shadow-pilot-${runId}-1`]: {
      'comparison.json': comparison,
      'selection-plan.json': shadow,
    },
    ...Object.fromEntries(
      shards.map((s, i) => [
        `ci-unit-component-mobile-${i + 1}-${runId}-1`,
        { 'jest-sanitized.json': s },
      ]),
    ),
  };
}
