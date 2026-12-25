import assert from 'node:assert/strict';
import test from 'node:test';
import { jobLimitSeconds, stageDeadlineSeconds } from '../ios-job-stages.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const testJobs = [
  ['ios-focused.yml', 'execution'],
  ...['calendar', 'debug', 'navigation', 'question', 'recording', 'release'].flatMap((name) =>
    Object.entries(workflow(`.github/workflows/ios-${name}-tests.yml`).jobs)
      .filter(([, job]) => job.steps)
      .map(([job]) => [`ios-${name}-tests.yml`, job]),
  ),
];

test('every hosted test job records in the background and always ends its recorder last', () => {
  assert.equal(testJobs.length, 29);
  for (const [file, job] of testJobs) {
    const { steps } = workflow('.github/workflows/' + file).jobs[job];
    const at = `${file} ${job}`;
    const index = steps.findIndex((step) => step.uses?.endsWith('/ios-progress-evidence'));
    assert.match(steps[index - 1].uses, /ios-host-bootstrap$/, at);
    // Test steps stay in the foreground without an exemption, so their exit status decides the job.
    for (const key of ['background', 'continue-on-error']) {
      // The comparison of #4671 adds one more recorder to the focused job, directly after the first.
      const recorders = steps.slice(index, index + (file === 'ios-focused.yml' ? 2 : 1));
      assert.deepEqual(
        steps.filter((step) => key in step),
        recorders,
        at,
      );
      for (const recorder of recorders) assert.equal(recorder[key], true, at);
    }
    const last = steps.at(-1);
    assert.equal(last.if, 'always()', at);
    assert.match(
      last.run ?? last.uses,
      /ios-progress\.mjs finish|ios-test-cohort-diagnostics$/,
      at,
    );
  }
  // Artifacts are named after the job key, so a repeated key would reject another job's checkpoint.
  assert.equal(new Set(testJobs.map(([, job]) => job)).size, testJobs.length);
  const [finish] = workflow('.github/actions/ios-test-cohort-diagnostics/action.yml').runs.steps;
  assert.match(finish.run, /ios-progress\.mjs finish artifacts\/ios-cohort$/);
  assert.equal(finish.if, 'always()');
});

test('checkpoints come before the test stop, and once more before the job limit', () => {
  const action = workflow('.github/actions/ios-progress-evidence/action.yml').runs.steps;
  const [reader, ...commands] = action.flatMap((step) => step.run ?? []);
  assert.match(reader, /ios-process-reader\.mjs start "\$EVIDENCE_DIRECTORY"$/);
  const parts = commands.map((run) => / record "\$EVIDENCE_DIRECTORY" (\S+) (\d+)(.*)$/.exec(run));
  assert.deepEqual(
    parts.map(([, name, , after]) => name + after),
    [
      'minute-5',
      'app-preparation app-preparation 180',
      'minute-10',
      'app-preparation app-preparation 180',
      'minute-15',
      'minute-19',
    ],
  );
  const due = parts.map(([, , seconds]) => Number(seconds));
  // The preparation checkpoint never holds back the next one of the job.
  assert.deepEqual(due, [300, 600, 600, 900, 900, 1140]);
  assert.ok(due.at(-2) < stageDeadlineSeconds['test-invocation']);
  assert.ok(due.at(-1) < jobLimitSeconds);
  for (const step of action) assert.equal(step['continue-on-error'], true);
  for (const step of action.filter((value) => value.uses)) {
    const [, name] = /\/progress\/([a-z0-9-]+)$/.exec(step.with.path);
    const late = step.name.endsWith('late start') ? '-late' : '';
    assert.equal(step.if, `steps.${name}${late}.outputs.written == 'true'`);
    assert.ok(step.with.name.startsWith('ios-progress-${{ github.job }}-' + name + '-'));
  }
  // Both steps use one artifact name, so only one of them may write.
  const late = action.find((step) => step.id === 'app-preparation-late');
  assert.equal(late.if, "steps.app-preparation.outputs.written != 'true'");
});
