import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import * as executionPlan from '../ios-test-execution-plan.mjs';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { MAC_JOBS } from '../rerun-unassigned-mac-jobs.mjs';
import { TRUSTED_HOST_WORKFLOWS } from '../swift-host-recovery.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const DIRECTORY = '.github/workflows';
const {
  IOS_INTEGRATION_COHORT_NAMES = [],
  IOS_TEST_COHORT_NAMES,
  iosTestExecutionPlan,
} = executionPlan;
const files = readdirSync(DIRECTORY).filter((file) => file.endsWith('.yml'));
const all = Object.fromEntries(files.map((file) => [file, workflow(`${DIRECTORY}/${file}`)]));
const INTEGRATION = 'integration-test.yml';
/** A person starts these; every other event starts a workflow by itself. */
const MANUAL_EVENTS = ['workflow_dispatch', 'workflow_call'];
/** These run whatever cohort or scenario their caller names, so each automatic call is checked. */
const SELECTABLE = ['ios-release-tests.yml', 'ios-debug-tests.yml', 'ios-focused.yml'];

/** The one automatic workflow that names its cohort itself. */
const SPEECH = 'ios-speech-integration.yml';
const identifiers = (cohort) => iosTestCohortTasks(cohort).flatMap((task) => task.identifiers);
const isUiTest = (identifier) => identifier.startsWith('OrotUITests/');
const runsUi = (cohort) => Boolean(cohort) && identifiers(cohort).some(isUiTest);

/** Every job of the workflows that some event other than a person can start, with its callers. */
function automaticJobs(workflows) {
  const found = [];
  const visit = (file, path) => {
    for (const [id, job] of Object.entries(workflows[file].jobs)) {
      const callee = job.uses?.startsWith('./') ? job.uses.split('/').at(-1) : undefined;
      found.push({ file, id, job, callee, path });
      // The callers of these decide what they run, so the call itself is judged instead.
      if (callee && !SELECTABLE.includes(callee) && !path.includes(callee))
        visit(callee, [...path, callee]);
    }
  };
  for (const [file, { on }] of Object.entries(workflows))
    if (Object.keys(on).some((event) => !MANUAL_EVENTS.includes(event))) visit(file, [file]);
  return found;
}

/** Name each automatic job that can start a UI or end-to-end test. */
function automaticUiStarts(workflows) {
  const allowed = {
    release_execution: ['ios-release-tests.yml', '${{ needs.plan.outputs.release_cohorts }}'],
    debug_execution: ['ios-debug-tests.yml', '${{ needs.plan.outputs.debug_cohorts }}'],
  };
  return automaticJobs(workflows)
    .filter(({ file, id, job, callee, path }) => {
      if (path.includes('e2e-test.yml') || callee === 'e2e-test.yml') return true;
      if (callee === 'ios-candidate.yml') return true;
      if (path.at(-1) === SPEECH) return job.steps.some(({ with: input }) => runsUi(input?.cohort));
      if (
        /run-ios-[a-z-]*test|ios-test-cohort-(?:executor|run)|xcodebuild test|simctl/.test(
          JSON.stringify(job.steps ?? []),
        )
      )
        return true;
      if (!SELECTABLE.includes(callee)) return false;
      if (file !== INTEGRATION) return true;
      if (callee === 'ios-focused.yml') return job.with.scenario_name !== 'group/authentication';
      return allowed[id]?.[0] !== callee || job.with.cohorts !== allowed[id][1];
    })
    .map(({ file, id }) => `${file}/${id}`);
}

test('only a person starts E2E Test', () => {
  const e2e = all['e2e-test.yml'];
  assert.deepEqual(Object.keys(e2e.on), ['workflow_dispatch']);
  assert.deepEqual(e2e.on.workflow_dispatch.inputs.mode.options, ['full', 'candidate', 'report']);
  assert.deepEqual(automaticUiStarts(all), []);
});

test('an automatic start of a UI test is found when it is added again', () => {
  const changed = (file, edit) => {
    const copy = structuredClone(all);
    edit(copy[file]);
    return automaticUiStarts(copy);
  };
  for (const event of ['schedule', 'push', 'pull_request', 'workflow_run'])
    assert.ok(
      changed('e2e-test.yml', ({ on }) => Object.assign(on, { [event]: {} })).length > 0,
      event,
    );
  const call = (uses, input) => (target) => {
    target.jobs.added = { uses: `./${DIRECTORY}/${uses}`, with: input };
  };
  for (const [file, uses, input] of [
    ['unit-test.yml', 'e2e-test.yml'],
    ['policy-check.yml', 'ios-candidate.yml'],
    ['ios-compile.yml', 'ios-release-tests.yml', { cohorts: '["core-ui"]' }],
    [INTEGRATION, 'ios-release-tests.yml', { cohorts: '["core-ui"]' }],
    [INTEGRATION, 'ios-focused.yml', { scenario_name: 'all' }],
  ])
    assert.ok(changed(file, call(uses, input)).includes(`${file}/added`), `${file} ${uses}`);
  const step = ({ jobs }) => {
    jobs.added = { steps: [{ uses: './.github/actions/ios-test-cohort-executor' }] };
  };
  assert.deepEqual(changed('unit-test.yml', step), ['unit-test.yml/added']);
  const speech = ({ jobs }) => {
    for (const { with: input } of jobs.speech_integration.steps)
      if (input?.cohort) input.cohort = 'speech';
  };
  assert.deepEqual(changed(SPEECH, speech), [`${SPEECH}/speech_integration`]);
});

test('no finished run and no script starts or repeats E2E Test', () => {
  for (const [file, { on }] of Object.entries(all))
    assert.ok(!on.workflow_run?.workflows.includes(all['e2e-test.yml'].name), file);
  assert.equal(Object.hasOwn(MAC_JOBS, `${DIRECTORY}/e2e-test.yml`), false);
  const scripts = readdirSync('scripts', { recursive: true })
    .filter((file) => /\.(?:mjs|js|sh)$/.test(file) && !/(?:^|\/)tests\//.test(file))
    .map((file) => `scripts/${file}`);
  for (const file of [...scripts, ...files.map((name) => `${DIRECTORY}/${name}`)])
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      /\/dispatches\b|gh workflow run|createWorkflowDispatch/,
      file,
    );
});

test('the daily integration run contains every integration test and no UI test', () => {
  const daily = all[INTEGRATION];
  assert.deepEqual(Object.keys(daily.on), ['schedule', 'workflow_dispatch']);
  assert.equal(daily.on.schedule.length, 1);
  const plan = daily.jobs.plan.steps.find((step) => step.id === 'plan');
  assert.deepEqual(JSON.parse(plan.env.OROT_IOS_TEST_COHORTS), IOS_INTEGRATION_COHORT_NAMES);
  assert.equal(plan.env.OROT_IOS_OAUTH_TESTS, 'true');
  const runs = iosTestExecutionPlan(IOS_INTEGRATION_COHORT_NAMES).flatMap(({ cohort }) =>
    identifiers(cohort),
  );
  assert.deepEqual(runs.filter(isUiTest), []);
  assert.equal(new Set(runs).size, runs.length);

  // This one reads what the UI journey before it saved, so it has no result of its own.
  const journey =
    'OrotIntegrationTests/AutomaticSpeechPersistenceTests/testSavedSpeechFieldsSurviveNewProcessWithoutRecognition';
  const expected = IOS_TEST_COHORT_NAMES.flatMap(identifiers).filter(
    (identifier) => !isUiTest(identifier) && identifier !== journey,
  );
  assert.deepEqual(runs.toSorted(), expected.toSorted());
  assert.ok(iosTestInventory('core', 'authentication').every((name) => !isUiTest(name)));
  assert.equal(daily.jobs.authentication.with.scenario_name, 'group/authentication');
});

test('a missing, skipped or failed part fails the daily integration run', () => {
  const { jobs } = all[INTEGRATION];
  const parts = Object.keys(jobs).filter((id) => id !== 'completeness');
  assert.deepEqual(jobs.completeness.needs.toSorted(), parts.toSorted());
  assert.equal(jobs.completeness.if, '${{ always() }}');
  assert.equal(jobs.completeness.with.validation_tier, 'integration');
  for (const [id, job] of Object.entries(jobs))
    assert.equal(job['continue-on-error'], undefined, id);
  // The Keychain tests need no product of the other jobs, so their failures must not skip it.
  assert.equal(jobs.authentication.if, "${{ !cancelled() && needs.plan.result == 'success' }}");
});

test('the daily unit run includes the Swift host regressions and its result counts', () => {
  const unit = all['unit-test.yml'];
  assert.equal(unit.on.schedule.length, 1);
  assert.doesNotMatch(unit.jobs.host_regressions.if, /schedule/);
  assert.equal(unit.jobs.host_regressions['continue-on-error'], undefined);
  assert.ok(TRUSTED_HOST_WORKFLOWS[`${DIRECTORY}/unit-test.yml`].includes('schedule'));
  assert.equal(MAC_JOBS[`${DIRECTORY}/unit-test.yml`], unit.jobs.host_regressions.name);
});
