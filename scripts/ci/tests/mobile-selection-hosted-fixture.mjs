import { affectedPaths } from '../check-scope.mjs';
import { decidePlan } from '../mobile-selection-decision.mjs';
import { createEvidenceReader } from '../mobile-selection-evidence.mjs';
import {
  findMissedFailures,
  HEALTH_ARTIFACT,
  nextHealthState,
  readMainHistory,
} from '../mobile-selection-health.mjs';
import { predictAffectedTests } from '../mobile-selection-plan.mjs';
import { evaluateQualification } from '../mobile-selection-qualification.mjs';
import {
  change,
  DIGESTS,
  inputsFixture,
  mapFixture,
  MERGE,
  pullRequest,
  qualificationRecord,
  REPOSITORY,
  sha,
  sourcePath,
  TESTS,
  VERSIONS,
} from './mobile-selection-fixtures.mjs';

const WORKFLOW = '.github/workflows/unit-test.yml';
export const PASSED = { complete: true, passedTests: TESTS, failedTests: [] };
export const failing = (...tests) => ({ complete: true, passedTests: [], failedTests: tests });
export const qualify = (overrides) =>
  evaluateQualification(JSON.stringify(qualificationRecord(overrides)), DIGESTS);
export const prediction = (tests) => ({
  complete: true,
  affected: new Map(tests.map((name) => [name, 'affected'])),
});

/** Simulate the Actions API for one repository, with run IDs in commit order on main. */
export function hosted({ change: respond = (value) => value } = {}) {
  const runs = [];
  const pulls = [];
  const files = new Map();
  const repository = { full_name: REPOSITORY, fork: false };
  const add = (run, artifacts = {}, jobs = {}) => {
    const id = runs.length + 1;
    const created = new Date(Date.now() - 3600000 + id * 60000).toISOString();
    runs.unshift({
      id,
      path: WORKFLOW,
      status: 'completed',
      conclusion: 'success',
      run_attempt: 1,
      created_at: created,
      updated_at: created,
      repository,
      head_repository: repository,
      jobs,
      ...run,
    });
    for (const [name, value] of Object.entries(artifacts))
      files.set(`${id}/${name.replace('$RUN', id)}`, value);
    return id;
  };
  const readJson = async (path) => {
    const url = new URL(path, 'https://api.invalid/');
    const id = Number(/runs\/(\d+)\//.exec(url.pathname)?.[1]);
    if (url.pathname.endsWith('/artifacts')) {
      const name = url.searchParams.get('name');
      return { artifacts: files.has(`${id}/${name}`) ? [{ name, expired: false }] : [] };
    }
    if (url.pathname.endsWith('/jobs')) {
      const { jobs } = runs.find((run) => run.id === id);
      const list = Object.entries(jobs).map(([name, conclusion]) => ({ name, conclusion }));
      return respond({ total_count: list.length, jobs: list }, path);
    }
    if (url.pathname.endsWith('/pulls')) return pulls;
    const branch = url.searchParams.get('branch');
    const head = url.searchParams.get('head_sha');
    const listed = runs.filter((run) =>
      head ? run.head_sha === head : run.head_branch === branch,
    );
    const page = listed.slice(0, Number(url.searchParams.get('per_page')));
    return respond({ total_count: listed.length, workflow_runs: page }, path);
  };
  const evidence = createEvidenceReader({
    repository: REPOSITORY,
    readJson,
    download: (id, name) => files.get(`${id}/${name}`),
    isAncestor: (older, newer) => newer === MERGE || Number(`0x${older}`) <= Number(`0x${newer}`),
  });
  return { add, evidence, files, pulls, runs };
}

/** Run one complete main validation the way the audit command does. */
export async function mainRun(
  github,
  number,
  {
    results = PASSED,
    predicted = [],
    qualification,
    event = 'push',
    audited = true,
    pullRequestPlan,
  } = {},
) {
  const revision = sha(number);
  const history = await readMainHistory(github.evidence, { auditing: true });
  const comparison = findMissedFailures({
    prediction: prediction(predicted),
    results,
    revision,
    runId: number,
    pullRequestPlan,
  });
  const state = nextHealthState({
    previous: history.states,
    unaudited: history.unaudited,
    historyComplete: history.complete || number === 1,
    comparison,
    qualification,
    revision,
    runId: number,
  });
  const passed = results.complete && !results.failedTests.length;
  github.add(
    { event, head_branch: 'main', head_sha: revision, conclusion: passed ? 'success' : 'failure' },
    {
      ...(audited ? { [HEALTH_ARTIFACT]: state } : {}),
      'ci-mobile-test-map-$RUN-1': mapFixture({ commitSha: revision }),
    },
    {
      'mobile_shard_1 / mobile-1': passed ? 'success' : results.complete ? 'failure' : 'cancelled',
      'mobile_shard_2 / mobile-2': 'success',
      'mobile_shadow_pilot / Mobile shadow selection pilot': audited ? 'success' : 'failure',
    },
  );
  return state;
}

export const decide = (
  github,
  qualification,
  {
    env = {},
    payload = pullRequest({ base: { ...pullRequest().pull_request.base, sha: sha(999) } }),
    inputs = inputsFixture(),
    changed = `M\0${sourcePath('alpha')}\0`,
  } = {},
) =>
  decidePlan({
    env: {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_SHA: MERGE,
      GITHUB_RUN_ID: '5000',
      ...env,
    },
    payload,
    tests: TESTS,
    qualification,
    evidence: () => github.evidence,
    readChanges: (event, details) => affectedPaths(event, details, () => changed),
    readInputs: () => inputs,
    predictTests: (map, comparisons) =>
      predictAffectedTests({
        map,
        inputs,
        currentVersions: VERSIONS,
        comparisons: comparisons.map(([from, to]) => ({
          from,
          to,
          diffEntries: [change(sourcePath('alpha'))],
        })),
      }),
  });
