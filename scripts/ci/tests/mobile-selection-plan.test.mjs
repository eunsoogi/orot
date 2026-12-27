import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeRunReason,
  countDispositions,
  planMobileTests,
  predictAffectedTests,
  selectedRunProblems,
} from '../mobile-selection-plan.mjs';
import {
  change,
  HEAD,
  inputsFixture,
  mapFixture,
  MERGE,
  NAMES,
  pullRequest,
  sourcePath,
  testPath,
  TESTS,
  VERSIONS,
} from './mobile-selection-fixtures.mjs';

const ALPHA = testPath('alpha');
const BETA = testPath('beta');

function predict(entries, { map = mapFixture(), inputs = inputsFixture() } = {}) {
  return predictAffectedTests({
    map,
    inputs,
    currentVersions: VERSIONS,
    readFileAtRev: () => null,
    revision: MERGE,
    diffEntries: entries,
  });
}

function plan(entries, options = {}) {
  const inputs = options.inputs ?? inputsFixture();
  const prediction = predict(entries, { ...options, inputs });
  return planMobileTests({ tests: inputs.tests, prediction, inputs, reuse: true, ...options });
}

const pass = (inputs, tests = TESTS) => ({
  runId: 11,
  headSha: HEAD,
  passed: Object.fromEntries(tests.map((name) => [name, inputs.digests[name]])),
});

test('a mapped edit runs its tests in one job and reports a disposition for every test', () => {
  const result = plan([change(sourcePath('alpha')), change('docs/guide.md')]);
  assert.equal(result.mode, 'selected');
  assert.deepEqual(Object.keys(result.tests).sort(), TESTS);
  assert.deepEqual(countDispositions(result), { run: 1, reuse: 0, skip: 19 });
  assert.equal(result.tests[ALPHA].action, 'run');
});

test('an identical input reuses a pass; a changed or unknown input runs again', () => {
  const inputs = inputsFixture();
  const edited = [change(sourcePath('alpha')), change(sourcePath('beta'))];
  const earlier = pass(inputs);
  const changedBeta = { ...earlier, passed: { ...earlier.passed, [BETA]: 'f'.repeat(64) } };
  const result = plan(edited, { inputs, priorPasses: [changedBeta] });
  assert.deepEqual(result.tests[ALPHA], {
    action: 'reuse',
    reason: 'identical-inputs',
    runId: 11,
    headSha: HEAD,
  });
  assert.equal(result.tests[BETA].action, 'run');

  for (const options of [
    { priorPasses: [] },
    { priorPasses: [pass(inputs, [BETA])] },
    { priorPasses: [earlier], reuse: false },
    { priorPasses: [earlier], inputs: { ...inputs, digests: {} } },
    {
      priorPasses: [earlier],
      inputs: { ...inputs, alwaysRun: { [ALPHA]: 'dynamic-code-loader' } },
    },
  ])
    assert.equal(
      plan([change(sourcePath('alpha'))], { inputs, ...options }).tests[ALPHA].action,
      'run',
    );
});

test('changed tests, direct file readers and tests without recorded lines never reuse a pass', () => {
  const inputs = inputsFixture({ fileReaders: [BETA] });
  const priorPasses = [pass(inputs)];
  const empty = mapFixture();
  empty.tests[testPath('gamma')].files = {};
  const absent = mapFixture();
  delete absent.tests[testPath('gamma')];
  for (const map of [empty, absent]) {
    const result = plan([change(ALPHA)], { inputs, map, priorPasses });
    assert.deepEqual(
      [ALPHA, BETA, testPath('gamma')].map((name) => result.tests[name]),
      [
        { action: 'run', reason: 'changed-test' },
        { action: 'run', reason: 'direct-file-reader' },
        { action: 'run', reason: 'no-recorded-lines' },
      ],
    );
  }
});

test('a change that the map cannot follow runs the complete suite', () => {
  const edit = change(sourcePath('alpha'));
  const cases = [
    // The first pilot selector missed this deletion on a hosted run.
    change('apps/mobile/e2e/backupContainerSnapshot.js', 'deleted'),
    change('apps/mobile/e2e/backupContainerSnapshot.js'),
    change(sourcePath('alpha'), 'deleted'),
    change(sourcePath('new'), 'added'),
    change(sourcePath('alpha'), 'renamed', { newPath: sourcePath('alpha.ios') }),
    change('apps/mobile/src/fixture.json'),
    change('apps/mobile/src/__mocks__/native.ts'),
    change('apps/mobile/test-support/setup.ts'),
    change('apps/mobile/App.tsx'),
    change('apps/mobile/jest.config.js'),
    change('packages/storage/__tests__/support.ts'),
    change('packages/storage/package.json'),
    change('pnpm-lock.yaml'),
    change('.nvmrc'),
    change('scripts/nutrition-reference/database.mjs'),
    change('.github/workflows/unit-test.yml'),
  ];
  for (const entry of cases) {
    const result = plan([edit, entry]);
    assert.equal(result.mode, 'full', entry.newPath);
    assert.ok(Object.values(result.tests).every(({ action }) => action === 'run'));
    assert.ok(result.reason.endsWith(`:${entry.newPath}`), result.reason);
  }
  assert.equal(plan(null).reason, 'diff-unavailable');
});

test('a stale, mismatched or empty map and an oversized selection run the complete suite', () => {
  const edit = [change(sourcePath('alpha'))];
  for (const map of [
    mapFixture({ createdAt: '2020-01-01T00:00:00Z' }),
    mapFixture({ versions: { ...VERSIONS, node: '1' } }),
    mapFixture({ tests: {} }),
  ])
    assert.equal(plan(edit, { map }).mode, 'full');
  // One of five shards runs four of these twenty tests, so a fifth test needs the complete suite.
  const edits = (count) => NAMES.slice(0, count).map((name) => change(sourcePath(name)));
  assert.equal(plan(edits(4)).mode, 'selected');
  assert.equal(plan(edits(5)).reason, 'selection-exceeds-one-job');
  assert.equal(plan([change('docs/guide.md')]).reason, 'no-selected-tests');
});

test('forks, repeated runs, the manual switch and every other event run in full', () => {
  const event = (overrides = {}) =>
    completeRunReason({
      eventName: 'pull_request',
      payload: pullRequest(),
      runAttempt: '1',
      force: '',
      ...overrides,
    });
  assert.equal(event(), null);
  const { head, base } = pullRequest().pull_request;
  const fork = { ...head, repo: { full_name: 'someone/orot', fork: true } };
  assert.equal(event({ payload: pullRequest({ head: fork }) }), 'untrusted-head-repository');
  assert.equal(
    event({ payload: pullRequest({ head: { ...head, repo: null } }) }),
    'untrusted-head-repository',
  );
  assert.equal(event({ payload: null }), 'untrusted-head-repository');
  const foreign = { ...base, repo: { full_name: 'someone/orot' } };
  assert.equal(event({ payload: pullRequest({ base: foreign }) }), 'untrusted-base-repository');
  assert.equal(event({ runAttempt: '2' }), 'repeated-run');
  for (const force of ['true', '1', 'on', 'no']) assert.equal(event({ force }), 'forced');
  for (const eventName of ['push', 'schedule', 'workflow_dispatch', ''])
    assert.match(event({ eventName }), /^complete-/);
});

test('a selected run passes only with a verified result for every current test', () => {
  const selected = {
    schemaVersion: 1,
    revision: MERGE,
    ...plan([change(sourcePath('alpha'))]),
  };
  const good = { complete: true, passedTests: [ALPHA], failedTests: [] };
  const problems = (overrides = {}) =>
    selectedRunProblems({
      plan: selected,
      tests: TESTS,
      results: good,
      revision: MERGE,
      ...overrides,
    });
  assert.deepEqual(problems(), []);
  for (const overrides of [
    { results: null },
    { results: { ...good, complete: false } },
    { results: { ...good, passedTests: [] } },
    { results: { ...good, passedTests: [], failedTests: [ALPHA] } },
    { revision: HEAD },
    { revision: undefined },
    { plan: null },
    { plan: { ...selected, mode: 'full' } },
    { tests: [...TESTS, testPath('unplanned')] },
    { tests: TESTS.slice(1) },
    { plan: { ...selected, tests: { ...selected.tests, [BETA]: { action: 'reuse' } } } },
    { plan: { ...selected, tests: { ...selected.tests, [BETA]: { action: 'skip' } } } },
  ])
    assert.notEqual(problems(overrides).length, 0, JSON.stringify(overrides).slice(0, 80));
});
