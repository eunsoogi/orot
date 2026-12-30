import { countDispositions } from '../mobile-selection-plan.mjs';
import { createPrMissEvidenceReader } from '../mobile-pr-miss-evidence.mjs';
import { compareShadowWithAuthoritative } from '../mobile-shadow-compare.mjs';

export const PR_REPOSITORY = 'eunsoogi/orot';
export const PR_ANCHOR = {
  report: 'https://github.com/eunsoogi/orot/issues/4276#issuecomment-1',
  selectorVersion: 'a'.repeat(64),
  startedAt: '2026-12-22T13:17:40Z',
  reviewedThrough: '2026-12-29T03:31:56Z',
};
export const PR_NOW = Date.parse('2026-12-30T09:00:00Z');
export const prSha = (id) => id.toString(16).padStart(40, '0');
export const PR_TESTS = Array.from(
  { length: 10 },
  (_, index) => `apps/mobile/src/__tests__/reader-${index}.test.ts`,
);
export const PR_MISSED = PR_TESTS[5];
const OWN = { id: 1400991370, full_name: PR_REPOSITORY, fork: false };
const WORKFLOW = '.github/workflows/unit-test.yml';
export function prEvidenceFixture() {
  const runs = [];
  const attempts = new Map();
  const jobs = new Map();
  const artifacts = new Map();
  const files = new Map();
  const commits = new Map();
  const calls = [];
  let artifactId = 1000;
  function addAttempt(
    run,
    number,
    {
      mode = 'full',
      failed = [],
      selected = [PR_TESTS[0]],
      incomplete = false,
      status = 'completed',
      updatedAt = '2026-12-30T07:19:28Z',
      noReport = false,
      skipJobs = false,
    } = {},
  ) {
    const identity = {
      ...run,
      run_attempt: number,
      status,
      updated_at: updatedAt,
      conclusion: status !== 'completed' ? null : failed.length ? 'failure' : 'success',
    };
    attempts.set(`${run.id}/${number}`, identity);
    Object.assign(run, identity);
    const {
      head_sha: head,
      pull_requests: [pull],
    } = run;
    const base = pull.base.sha;
    const revision = prSha(run.id * 10 + 2);
    const plan = {
      schemaVersion: 1,
      mode,
      revision,
      tests: Object.fromEntries(
        PR_TESTS.map((test) => [
          test,
          mode === 'selected' && !selected.includes(test)
            ? { action: 'skip', reason: 'not-affected' }
            : { action: 'run' },
        ]),
      ),
    };
    plan.counts = countDispositions(plan);
    const shadow = {
      schemaVersion: 1,
      fullTestingRequired: true,
      complete: true,
      mode: 'shadow-selected',
      selectorVersion: PR_ANCHOR.selectorVersion,
      headSha: head,
      baseSha: base,
      mapCommitSha: base,
      diffHeadSha: revision,
      diffBaseSha: base,
      totalTests: PR_TESTS.length,
      selectedCount: selected.length,
      selectedFraction: selected.length / PR_TESTS.length,
      selectedTests: selected,
    };
    const report = compareShadowWithAuthoritative({
      shadowPlan: shadow,
      authoritativeResult: {
        complete: !incomplete && mode === 'full',
        totalSuites: PR_TESTS.length,
        failedTests: failed,
        durationMs: 100,
      },
      prNumber: pull.number,
      headSha: head,
    });
    const put = (name, data) => {
      const entry = {
        id: artifactId++,
        name,
        expired: false,
        workflow_run: {
          id: run.id,
          repository_id: OWN.id,
          head_repository_id: OWN.id,
          head_branch: run.head_branch,
          head_sha: head,
        },
      };
      artifacts.set(`${run.id}/${name}`, entry);
      for (const [file, value] of Object.entries(data))
        files.set(`${run.id}/${name}/${file}`, value);
    };
    put(`ci-mobile-plan-${run.id}-${number}`, { 'plan.json': plan });
    if (!noReport)
      put(`ci-mobile-shadow-pilot-${run.id}-${number}`, {
        'comparison.json': report,
        'selection-plan.json': shadow,
      });
    for (let lane = 1; lane <= 5; lane += 1) {
      const paths = PR_TESTS.slice((lane - 1) * 2, lane * 2);
      put(`ci-unit-component-mobile-${lane}-${run.id}-${number}`, {
        'jest-sanitized.json': {
          complete: true,
          totalSuites: paths.length,
          durationMs: 20,
          passedTests: paths.filter((test) => !failed.includes(test)),
          failedTests: paths.filter((test) => failed.includes(test)),
        },
      });
    }
    jobs.set(
      `${run.id}/${number}`,
      [
        { name: 'Select Unit Test scope', conclusion: 'success' },
        ...Array.from({ length: 5 }, (_, index) => ({
          name: `mobile_shard_${index + 1} / mobile-${index + 1}`,
          conclusion: skipJobs ? 'skipped' : failed.length && index === 2 ? 'failure' : 'success',
        })),
        {
          name: 'mobile_shadow_pilot / Mobile shadow selection pilot',
          conclusion: skipJobs ? 'skipped' : noReport && status !== 'completed' ? null : 'success',
        },
      ].map((job, index) => ({
        ...job,
        id: run.id * 1000 + number * 10 + index,
        run_id: run.id,
        run_attempt: number,
        head_sha: head,
        status,
      })),
    );
    commits.set(revision, { sha: revision, parents: [{ sha: base }, { sha: head }] });
    return { report, shadow, plan };
  }
  function add(id, options = {}) {
    const head = prSha(id * 10);
    const base = prSha(id * 10 + 1);
    const run = {
      id,
      event: 'pull_request',
      path: WORKFLOW,
      head_sha: head,
      head_branch: `work/pr-${id}`,
      repository: OWN,
      head_repository: OWN,
      created_at: options.createdAt ?? '2026-12-30T06:38:17Z',
      pull_requests: [
        {
          number: id,
          head: { sha: head, repo: { id: OWN.id } },
          base: { sha: base, repo: { id: OWN.id } },
        },
      ],
    };
    runs.push(run);
    const data = addAttempt(run, 1, options);
    return { run, ...data };
  }

  const page = (url, field, rows) => {
    const size = Number(url.searchParams.get('per_page'));
    const start = (Number(url.searchParams.get('page')) - 1) * size;
    return { total_count: rows.length, [field]: rows.slice(start, start + size) };
  };

  const readJson = async (path) => {
    calls.push(path);
    const url = new URL(path, 'https://api.invalid/');
    if (
      url.pathname.endsWith('/workflows/unit-test.yml/runs') &&
      url.searchParams.get('event') === 'pull_request'
    ) {
      const [from, to] = url.searchParams.get('created').split('..').map(Date.parse);
      return page(
        url,
        'workflow_runs',
        runs
          .filter((run) => Date.parse(run.created_at) >= from && Date.parse(run.created_at) <= to)
          .sort((left, right) => right.id - left.id),
      );
    }
    const run = /\/actions\/runs\/(\d+)\//.exec(url.pathname)?.[1];
    const attempt = /\/attempts\/(\d+)/.exec(url.pathname)?.[1];
    if (run && url.pathname.endsWith('/artifacts')) {
      const rows = [...artifacts.entries()]
        .filter(
          ([key, value]) =>
            key.startsWith(`${run}/`) && value.name === url.searchParams.get('name'),
        )
        .map(([, value]) => value);
      return page(url, 'artifacts', rows);
    }
    if (run && attempt && url.pathname.endsWith('/jobs'))
      return page(url, 'jobs', jobs.get(`${run}/${attempt}`) ?? []);
    if (run && attempt) return attempts.get(`${run}/${attempt}`);
    if (url.pathname.includes('/git/commits/')) return commits.get(url.pathname.split('/').at(-1));
    throw new Error(`unexpected fixture API: ${path}`);
  };

  const download = async (run, name, file) => {
    calls.push(`download:${run}/${name}/${file}`);
    const value = files.get(`${run}/${name}/${file}`);
    if (!value) throw new Error('missing artifact fixture file');
    return value;
  };
  return {
    add,
    addAttempt,
    runs,
    attempts,
    jobs,
    artifacts,
    files,
    commits,
    calls,
    readJson,
    download,
    now: () => PR_NOW,
  };
}

export function prEvidenceSetup() {
  const github = prEvidenceFixture();
  const read = createPrMissEvidenceReader({ repository: PR_REPOSITORY, ...github });
  return { github, read: (options = {}) => read({ anchor: PR_ANCHOR, ...options }) };
}
