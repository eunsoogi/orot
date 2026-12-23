import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const load = (path) =>
  yaml.load(readFileSync(new URL(`../../../.github/${path}.yml`, import.meta.url), 'utf8'));
const jobsOf = (name) => load(`workflows/${name}`).jobs;
const indexOf = (steps, text) =>
  steps.findIndex((step) => `${step.uses ?? ''} ${step.run ?? ''}`.includes(text));

test('one job decides the partition before any shard starts', () => {
  const { selection, ...jobs } = jobsOf('unit-test');
  const action = load('actions/assign-mobile-shards/action').runs.steps;
  assert.equal(indexOf(action, 'actions/cache/restore@'), 0);
  assert.equal(indexOf(action, 'mobile-shard-assignment.mjs assign'), 1);
  assert.equal(action[1]['continue-on-error'], undefined);
  const assign = indexOf(selection.steps, './.github/actions/assign-mobile-shards');
  const publish = indexOf(selection.steps, 'actions/upload-artifact@');
  assert.ok(assign >= 0 && assign < publish);
  assert.equal(selection.steps[assign]['continue-on-error'], undefined);
  assert.equal(selection.steps[publish].with['if-no-files-found'], 'error');
  for (const shard of [1, 2, 3]) {
    const job = jobs[`mobile_shard_${shard}`];
    assert.equal(job.needs, 'selection');
    assert.equal(job.with.mobile_shards, '${{ needs.selection.outputs.mobile_plan }}');
  }
});

test('a lane uses the shared assignment, a selected plan or the release partition, never a mix', () => {
  const { steps } = jobsOf('unit-test-lane').test;
  const own = "inputs.mobile_shards != '' && inputs.mobile_plan == ''";
  const download = steps.find((step) => step.with?.name === '${{ inputs.mobile_shards }}');
  assert.equal(download.if, `\${{ ${own} }}`);
  assert.equal(download['continue-on-error'], undefined);
  const run = steps.find((step) => step.run?.includes('run-test-suite.sh'));
  assert.equal(
    run.env.OROT_MOBILE_SHARDS,
    `\${{ ${own} && 'artifacts/mobile-shards/shards.json' || '' }}`,
  );
  // Release lanes receive no assignment, so Jest's own path partition stays in force there.
  assert.deepEqual(jobsOf('release').unit_suite.with, { lane: '${{ matrix.lane }}' });
});

test('only complete main runs save durations, and losing them cannot stop the pilot', () => {
  const { steps } = jobsOf('mobile-shadow-pilot').pilot;
  const merge = steps[indexOf(steps, 'mobile-shard-assignment.mjs merge')];
  assert.equal(merge.if, "${{ github.ref == 'refs/heads/main' && inputs.shards_succeeded }}");
  const saves = steps.filter(({ with: input }) =>
    input?.key?.startsWith('mobile-test-durations-v1-'),
  );
  assert.equal(saves.length, 1);
  assert.match(saves[0].uses, /^actions\/cache\/save@[a-f0-9]{40}$/);
  assert.match(saves[0].if, /github\.ref == 'refs\/heads\/main'/);
  for (const step of [merge, saves[0]]) assert.equal(step['continue-on-error'], true);
});
