import { decidePlan } from '../mobile-selection-decision.mjs';
import { createEvidenceReader } from '../mobile-selection-evidence.mjs';
import {
  findMissedFailures,
  HEALTH_ARTIFACT,
  nextHealthState,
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
export function hosted() {
  const runs = [];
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
    if (url.pathname.endsWith('/jobs'))
      return {
        jobs: Object.entries(runs.find((run) => run.id === id).jobs).map(([name, conclusion]) => ({
          name,
          conclusion,
        })),
      };
    const branch = url.searchParams.get('branch');
    return { workflow_runs: runs.filter((run) => run.head_branch === branch) };
  };
  const evidence = createEvidenceReader({
    repository: REPOSITORY,
    readJson,
    download: (id, name) => files.get(`${id}/${name}`),
    isAncestor: (older, newer) => newer === MERGE || Number(`0x${older}`) <= Number(`0x${newer}`),
  });
  return { add, evidence, files, runs };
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
  const previous = [];
  for (const run of await github.evidence.mainRuns(10))
    previous.push(await github.evidence.artifact(run, HEALTH_ARTIFACT, 'health.json'));
  const comparison = findMissedFailures({
    prediction: prediction(predicted),
    results,
    revision,
    runId: number,
    pullRequestPlan,
  });
  const state = nextHealthState({
    previous: previous.filter(Boolean),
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
