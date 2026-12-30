import assert from 'node:assert/strict';
import test from 'node:test';
import { workflow } from '../../ci/tests/fixtures/ios-workflow.mjs';
import {
  REQUIRED_CI_JOBS,
  REQUIRED_CI_JOBS_BY_WORKFLOW,
  TRUSTED_CI_WORKFLOW_PATHS,
} from '../ci-required-jobs.mjs';

test('release gate separates 18 protected checks from the trusted Integration Test run', () => {
  const expected = {
    '.github/workflows/code-quality.yml': [
      'Maintained file inventory',
      'Lint / JavaScript',
      'Lint / TypeScript',
      'Lint / Swift',
      'Lint / Objective-C',
      'Lint / Shell',
      'Lint / Ruby',
      'Lint / YAML',
      'Lint / JSON',
      'Lint / XML',
      'Lint / Properties',
      'Source LOC policy',
      'Format check',
      'duplication / Duplication report',
    ],
    '.github/workflows/unit-test.yml': ['TypeScript typecheck', 'Unit and component tests'],
    '.github/workflows/policy-check.yml': ['CI, release, and quality gate tests'],
    '.github/workflows/ios-compile.yml': ['iOS app compile'],
  };

  assert.deepEqual(REQUIRED_CI_JOBS_BY_WORKFLOW, expected);
  assert.deepEqual(TRUSTED_CI_WORKFLOW_PATHS, [
    ...Object.keys(expected),
    '.github/workflows/integration-test.yml',
  ]);
  assert.deepEqual(REQUIRED_CI_JOBS, Object.values(expected).flat());
  assert.equal(REQUIRED_CI_JOBS.length, 18);
  assert.equal(REQUIRED_CI_JOBS_BY_WORKFLOW['.github/workflows/integration-test.yml'], undefined);
  assert.equal(new Set(REQUIRED_CI_JOBS).size, REQUIRED_CI_JOBS.length);
});

const laneWorkflow = '.github/workflows/unit-test-lane.yml';
const unitStep = 'Run unit and component tests';
const optionalCaches = {
  'Restore transformed test code': 'restore',
  'Save transformed test code': 'save',
};

function localWorkflow(uses) {
  return uses?.startsWith('./') ? uses.slice(2) : undefined;
}

/** GitHub displays a reusable check under its caller's name, followed by its leaf name. */
function jobContexts(read, id, job) {
  const name = job.name ?? id;
  const path = localWorkflow(job.uses);
  if (!path) return [name];
  return Object.entries(read(path).jobs).flatMap(([childId, child]) =>
    jobContexts(read, childId, child).map((context) => name + ' / ' + context),
  );
}

/** Follow the actual prerequisites and reusable calls of every protected context exactly once. */
function protectedJobs(read) {
  const jobs = new Map();
  function visit(path, id) {
    const key = path + '#' + id;
    if (jobs.has(key)) return;
    const job = read(path).jobs[id];
    assert.ok(job, 'Missing job ' + key);
    jobs.set(key, { path, id, job });
    for (const dependency of Array.isArray(job.needs) ? job.needs : [job.needs].filter(Boolean))
      visit(path, dependency);
    const called = localWorkflow(job.uses);
    if (called) for (const childId of Object.keys(read(called).jobs)) visit(called, childId);
  }
  for (const [path, contexts] of Object.entries(REQUIRED_CI_JOBS_BY_WORKFLOW)) {
    const definitions = Object.entries(read(path).jobs);
    for (const context of contexts) {
      const matches = definitions.filter(([id, job]) =>
        jobContexts(read, id, job).includes(context),
      );
      assert.equal(matches.length, 1, 'Missing or ambiguous required check: ' + context);
      visit(path, matches[0][0]);
    }
  }
  return jobs.values();
}

/** These existing non-test cache operations may fail without hiding the authoritative test result.
 * Restoration is only a performance optimization; cache saving follows the actual tests. */
function verifyOptionalCache(path, id, steps, index) {
  const step = steps[index];
  const operation = optionalCaches[step.name];
  if (path !== laneWorkflow || id !== 'test' || !operation) return false;
  const testIndex = steps.findIndex((candidate) => candidate.name === unitStep);
  assert.ok(testIndex >= 0, 'Missing authoritative unit test step');
  const actual = steps[testIndex];
  assert.match(actual.run, /scripts\/ci\/run-test-suite\.sh/);
  assert.equal(actual.if, undefined);
  assert.equal(actual['continue-on-error'], undefined, unitStep + ' continue-on-error');
  assert.equal(step['continue-on-error'], true);
  assert.equal(step.run, undefined);
  assert.match(step.uses, new RegExp('^actions/cache/' + operation + '@[0-9a-f]{40}$'));
  assert.ok(operation === 'restore' ? index < testIndex : index > testIndex, step.name);
  return true;
}

/** Local composite actions run inside the caller job; don't discard their wrapper step or nested
 * prerequisites when inspecting the failure semantics. Pinned remote actions are caller boundaries. */
function verifyRequiredFailures(load) {
  const definitions = new Map();
  const read = (path) => {
    if (!definitions.has(path)) definitions.set(path, load(path));
    return definitions.get(path);
  };
  const actions = new Set();
  function verifySteps(path, id, steps) {
    for (const [index, step] of steps.entries()) {
      const location = [path, id, step.name ?? step.uses ?? index].join(':');
      if (step['continue-on-error'] !== undefined)
        assert.ok(verifyOptionalCache(path, id, steps, index), location + ' continue-on-error');
      if (!step.uses?.startsWith('./')) continue;
      const actionPath = step.uses.slice(2) + '/action.yml';
      if (actions.has(actionPath)) continue;
      actions.add(actionPath);
      const definition = read(actionPath);
      if (definition.runs.using === 'composite')
        verifySteps(actionPath, 'composite', definition.runs.steps);
    }
  }
  for (const { path, id, job } of protectedJobs(read)) {
    assert.equal(job['continue-on-error'], undefined, path + '#' + id + ' continue-on-error');
    verifySteps(path, id, job.steps ?? []);
  }
}

test('required checks cannot hide failures in jobs, prerequisites or local action steps', () => {
  verifyRequiredFailures(workflow);
});

/** Mutations are in memory; the real workflow remains unchanged during the policy test. */
function fixtureWith(path, mutate) {
  const changed = structuredClone(workflow(path));
  mutate(changed);
  return (requested) => (requested === path ? changed : workflow(requested));
}

for (const [path, job, step] of [
  [laneWorkflow, 'test', unitStep],
  ['.github/workflows/code-quality.yml', 'inventory', 'Select checks for changed paths'],
  ['.github/workflows/policy-check.yml', 'gate_tests', 'Run CI, release, and quality gate tests'],
  ['.github/workflows/ios-compile.yml', 'device_compile', 'Compile the app target without signing'],
  [
    '.github/workflows/duplication-report.yml',
    'duplication',
    'Reject new product, test support and test duplicates',
  ],
]) {
  test('required job failure cannot be excused: ' + path + '#' + job, () => {
    assert.throws(
      () =>
        verifyRequiredFailures(
          fixtureWith(path, (copy) => {
            copy.jobs[job]['continue-on-error'] = true;
          }),
        ),
      /continue-on-error/,
    );
  });
  test('required step failure cannot be excused: ' + path + '#' + step, () => {
    assert.throws(
      () =>
        verifyRequiredFailures(
          fixtureWith(path, (copy) => {
            const target = copy.jobs[job].steps.find((candidate) => candidate.name === step);
            assert.ok(target, 'Missing mutation target: ' + step);
            target['continue-on-error'] = true;
          }),
        ),
      /continue-on-error/,
    );
  });
}

for (const [path, name] of [
  ['.github/actions/run-quality-surface/action.yml', 'Lint configured surface'],
  ['.github/actions/setup-linux-quality/action.yml', 'Install pinned quality tools'],
]) {
  test('required composite action failure cannot be excused: ' + name, () => {
    const read = fixtureWith(path, (copy) => {
      const target = copy.runs.steps.find((step) => step.name === name);
      assert.ok(target, 'Missing mutation target: ' + name);
      target['continue-on-error'] = true;
    });
    assert.throws(() => verifyRequiredFailures(read), /continue-on-error/);
  });
}

test('a reusable workflow caller cannot excuse its lane failure', () => {
  const read = fixtureWith('.github/workflows/unit-test.yml', (copy) => {
    copy.jobs.mobile_shard_1['continue-on-error'] = true;
  });
  assert.throws(() => verifyRequiredFailures(read), /mobile_shard_1 continue-on-error/);
});

test('an expression cannot excuse the authoritative test step', () => {
  const read = fixtureWith(laneWorkflow, (copy) => {
    copy.jobs.test.steps.find((step) => step.name === unitStep)['continue-on-error'] =
      '${{ inputs.lane != "" }}';
  });
  assert.throws(() => verifyRequiredFailures(read), /continue-on-error/);
});

test('an optional cache name cannot be used to excuse a different operation', () => {
  for (const [name, operation] of Object.entries(optionalCaches)) {
    const read = fixtureWith(laneWorkflow, (copy) => {
      const target = copy.jobs.test.steps.find((step) => step.name === name);
      target.uses =
        'actions/cache/' + (operation === 'save' ? 'restore' : 'save') + '@' + 'a'.repeat(40);
    });
    assert.throws(() => verifyRequiredFailures(read), /actions\/cache/);
  }
});
