import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSelectedDispatch,
  fullCoverageComplete,
  selectedLaneTests,
  selectedLaneReceipt,
  selectedDispatchProblems,
} from '../mobile-selected-dispatch.mjs';
import fixed from '../../jest/fixed-mobile-shards.cjs';

const revision = 'a'.repeat(40);
const runId = '52487565042';
const identity = { revision, runId, attempt: '1' };
const long = Object.keys(fixed).map((testFile) => 'apps/mobile/' + testFile);
const path = (index) => `apps/mobile/src/synthetic/__tests__/case-${index}.test.ts`;
const testFiles = Array.from({ length: 4882 }, (_, i) => path(i)).concat(long);
const fixture = (selected = [...long, ...testFiles.slice(0, 382)], tests = testFiles) => {
  const run = new Set(selected);
  const plan = {
    schemaVersion: 1,
    revision,
    mode: 'selected',
    counts: { run: run.size, skip: tests.length - run.size },
    tests: Object.fromEntries(
      tests.map((file) => [
        file,
        run.has(file)
          ? { action: 'run', reason: 'affected' }
          : { action: 'skip', reason: 'not-affected' },
      ]),
    ),
  };
  plan.dispatch = createSelectedDispatch(plan, identity);
  return plan;
};
const request = (plan, overrides = {}) => ({
  plan,
  tests: Object.keys(plan.tests),
  ...identity,
  ...overrides,
});
const artifact = (plan, lane, attempt = '1') => {
  const passedTests = selectedLaneTests(request(plan, { attempt }), lane);
  const results = { complete: true, totalSuites: passedTests.length, passedTests, failedTests: [] };
  const receipt = selectedLaneReceipt(request(plan, { attempt }), lane, results);
  return {
    name: `ci-unit-component-${lane}-${runId}-${attempt}`,
    receipt,
    results,
  };
};
const allArtifacts = (plan) =>
  Object.entries(plan.dispatch.lanes)
    .filter(([, paths]) => paths.length)
    .map(([lane]) => artifact(plan, lane));

test('402 selected paths including all fixed long files partition once, deterministically, into five lanes', () => {
  const plan = fixture();
  const lanes = Object.values(plan.dispatch.lanes);
  assert.deepEqual(
    lanes.map((paths) => paths.length),
    [81, 81, 80, 80, 80],
  );
  for (const [file, lane] of Object.entries(fixed))
    assert.ok(plan.dispatch.lanes[`mobile-${lane}`].includes('apps/mobile/' + file));
  const selected = Object.keys(plan.tests)
    .filter((file) => plan.tests[file].action === 'run')
    .sort();
  assert.deepEqual(lanes.flat().sort(), selected);
  const reversed = { ...plan, tests: Object.fromEntries(Object.entries(plan.tests).reverse()) };
  assert.deepEqual(createSelectedDispatch(reversed, identity), plan.dispatch);
});

test('no new size limit, and only nonempty lanes have work', () => {
  for (const selected of [[long[5]], [path(1)], testFiles]) {
    const plan = fixture(selected);
    const flattened = Object.values(plan.dispatch.lanes).flat().sort();
    assert.deepEqual(flattened, [...selected].sort());
    assert.deepEqual(
      selectedDispatchProblems({ ...request(plan), artifacts: allArtifacts(plan) }),
      [],
    );
  }
  assert.throws(() => fixture([]), /selected/i);
});

test('every active lane has its original or a retried result, while empty lanes cannot execute', () => {
  const plan = fixture();
  const artifacts = allArtifacts(plan);
  assert.deepEqual(selectedDispatchProblems({ ...request(plan), artifacts }), []);
  artifacts[3] = artifact(plan, 'mobile-4', '2');
  assert.deepEqual(selectedDispatchProblems({ ...request(plan, { attempt: '2' }), artifacts }), []);
  assert.notEqual(
    selectedDispatchProblems({ ...request(plan), artifacts }).length,
    0,
    'future attempt',
  );
  const one = fixture([path(1)]);
  assert.throws(() => selectedLaneTests(request(one), 'mobile-2'), /empty|no selected/i);
  assert.throws(() => selectedLaneTests(request(plan), 'packages'), /lane/i);
});

test('missing, foreign, duplicate, misrouted, unsuccessful or incomplete artifacts cannot pass', () => {
  const plan = fixture();
  const artifacts = allArtifacts(plan);
  const first = artifacts[0];
  const withFirst = (replacement) => [replacement, ...artifacts.slice(1)];
  const result = (overrides) => {
    const results = { ...first.results, ...overrides };
    return withFirst({
      ...first,
      results,
      receipt: selectedLaneReceipt(request(plan), first.receipt.lane, results),
    });
  };
  for (const invalid of [
    artifacts.slice(1),
    [...artifacts, first],
    withFirst({ ...first, name: 'foreign' }),
    withFirst({ ...first, receipt: { ...first.receipt, revision: 'b'.repeat(40) } }),
    withFirst({ ...first, receipt: { ...first.receipt, runId: '123' } }),
    withFirst({ ...first, receipt: { ...first.receipt, planAttempt: '2' } }),
    withFirst({ ...first, receipt: { ...first.receipt, lane: 'mobile-2' } }),
    withFirst({ ...first, receipt: null }),
    result({ complete: false }),
    result({ failedTests: [path(0)] }),
    result({ passedTests: first.results.passedTests.slice(1) }),
    result({ passedTests: [...first.results.passedTests.slice(1), first.results.passedTests[1]] }),
    result({
      passedTests: [...first.results.passedTests.slice(1), artifacts[1].results.passedTests[0]],
    }),
    result({ totalSuites: 0 }),
    result({ passedTests: [...first.results.passedTests, path(4000)] }),
  ])
    assert.notEqual(selectedDispatchProblems({ ...request(plan), artifacts: invalid }).length, 0);
});

test('malformed/foreign plan, inventory changes, invalid counts/dispositions and changed dispatch fail closed', () => {
  const plan = fixture();
  const artifacts = allArtifacts(plan);
  const withPlan = (overrides) =>
    request({ ...plan, ...overrides }, { tests: Object.keys(plan.tests) });
  for (const invalid of [
    request(plan, { revision: 'b'.repeat(40) }),
    request(plan, { runId: '123' }),
    request(plan, { tests: Object.keys(plan.tests).slice(1) }),
    request(plan, { tests: [...Object.keys(plan.tests), path(9000)] }),
    withPlan({ dispatch: null }),
    withPlan({ mode: 'full' }),
    withPlan({ counts: { ...plan.counts, run: 401 } }),
    withPlan({
      tests: {
        ...plan.tests,
        [path(4000)]: {
          action: 'reuse',
          reason: 'identical-inputs',
          runId: 11,
          headSha: 'b'.repeat(40),
        },
      },
    }),
    withPlan({ dispatch: { ...plan.dispatch, lanes: { ...plan.dispatch.lanes, 'mobile-2': [] } } }),
  ])
    assert.notEqual(selectedDispatchProblems({ ...invalid, artifacts }).length, 0);
});

test('five selected shards never qualify; five complete full shards must cover every suite exactly once', () => {
  const plan = fixture();
  const selected = allArtifacts(plan).map(({ results }) => results);
  assert.equal(fullCoverageComplete('selected', testFiles, selected), false);
  assert.equal(fullCoverageComplete('full', testFiles, selected), false);
  const full = testFiles
    .reduce(
      (lanes, file, index) => {
        lanes[index % 5].push(file);
        return lanes;
      },
      [[], [], [], [], []],
    )
    .map((paths, index) => ({
      complete: true,
      totalSuites: paths.length,
      passedTests: index === 1 ? paths.slice(1) : paths,
      failedTests: index === 1 ? paths.slice(0, 1) : [],
    }));
  assert.equal(fullCoverageComplete('full', testFiles, full), true);
  assert.equal(fullCoverageComplete(undefined, testFiles, full), false);
  assert.equal(fullCoverageComplete('selected', testFiles, full), false);
  assert.equal(fullCoverageComplete('full', testFiles, full.slice(1)), false);
  assert.equal(
    fullCoverageComplete('full', testFiles, [
      { ...full[0], totalSuites: full[0].totalSuites + 1 },
      ...full.slice(1),
    ]),
    false,
  );
  assert.equal(
    fullCoverageComplete('full', testFiles, [
      { ...full[0], passedTests: [full[1].passedTests[0], ...full[0].passedTests.slice(1)] },
      ...full.slice(1),
    ]),
    false,
  );
});
