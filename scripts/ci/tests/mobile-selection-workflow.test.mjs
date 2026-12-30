import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectIosCompile } from '../ios-compile-selection.mjs';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import { selectChecksForEvent } from '../select-changed-paths.mjs';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = (name) =>
  yaml.load(readFileSync(join(root, `.github/workflows/${name}.yml`), 'utf8'));
const action = (name) =>
  yaml.load(readFileSync(join(root, `.github/actions/${name}/action.yml`), 'utf8'));
const SHARDS = Array.from({ length: MOBILE_SHARD_COUNT }, (_, index) => index + 1);
test('selection allocates all nonempty lanes inside the required result', () => {
  const { jobs, on, permissions } = workflow('unit-test');
  assert.deepEqual(permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(on), ['pull_request', 'push', 'workflow_dispatch', 'schedule']);
  const shards = Object.keys(jobs).filter((id) => id.startsWith('mobile_shard_'));
  assert.deepEqual(
    shards,
    SHARDS.map((id) => `mobile_shard_${id}`),
  );
  for (const id of SHARDS) {
    const job = jobs[`mobile_shard_${id}`];
    assert.equal(job.with.lane, `mobile-${id}`);
    assert.equal(
      job.with.mobile_plan,
      "${{ needs.selection.outputs.mobile_mode == 'selected' && needs.selection.outputs.mobile_plan || '' }}",
    );
    assert.ok(job.if.includes(`contains(needs.selection.outputs.mobile_lanes, 'mobile-${id}')`));
    const aggregate = jobs.unit_tests.steps.at(-1);
    const download = action('verify-selected-mobile').runs.steps.find(
      (step) => step.name === `Download selected mobile lane ${id}`,
    );
    assert.equal(
      aggregate.with[`mobile-${id}`],
      `\${{ needs.mobile_shard_${id}.outputs.results }}`,
    );
    assert.equal(download.if, `\${{ inputs.mobile-${id} != '' }}`);
    assert.equal(download.with.name, `\${{ inputs.mobile-${id} }}`);
    assert.equal(download.with.path, `artifacts/mobile-lanes/\${{ inputs.mobile-${id} }}`);
  }
  assert.equal(jobs.unit_tests.name, 'Unit and component tests');
  assert.equal(jobs.unit_tests.if, '${{ always() }}');
  const verify = jobs.unit_tests.steps.at(-1);
  assert.equal(verify.uses, './.github/actions/verify-selected-mobile');
  assert.match(
    action('verify-selected-mobile').runs.steps.at(-1).run,
    /run-mobile-selection\.mjs verify /,
  );
  assert.equal(verify['continue-on-error'], undefined);
  const scope = action('select-unit-scope');
  const selector = scope.runs.steps.find((step) => step.id === 'select');
  assert.equal(selector.env.SELECT_SWIFT_HOST, 'true');
  assert.equal(selector.env.FORCE_SWIFT_HOST, '${{ inputs.force-swift-host }}');
  assert.equal(
    jobs.selection.steps.at(-1).with['force-swift-host'],
    '${{ vars.OROT_FORCE_SWIFT_HOST }}',
  );
  const plan = action('select-unit-scope').runs.steps.find((step) => step.id === 'mobile');
  assert.equal(plan['continue-on-error'], undefined);
  assert.equal(plan.env.OROT_FULL_MOBILE_TESTS, '${{ inputs.full-mobile-tests }}');
  assert.equal(
    jobs.selection.steps.at(-1).with['full-mobile-tests'],
    '${{ vars.OROT_FULL_MOBILE_TESTS }}',
  );
});

test('daily and release validation run the complete suite and a real compile', () => {
  for (const name of ['unit-test', 'ios-compile'])
    assert.deepEqual(workflow(name).on.schedule, [{ cron: '0 17 * * *' }]);
  for (const event of ['schedule', 'workflow_dispatch']) {
    assert.equal(selectChecksForEvent(event, {}).unit_tests, true);
    assert.equal(selectIosCompile(event, {}).compile, true);
  }
  const { jobs } = workflow('release');
  assert.deepEqual(jobs.publish.needs, ['verify', 'host_regressions', 'unit_suite', 'ios_compile']);
  assert.deepEqual(jobs.unit_suite.strategy.matrix.lane, [
    ...SHARDS.map((id) => `mobile-${id}`),
    'packages',
  ]);
  // No plan reaches the release lanes, so nothing there can be selected or reused.
  assert.deepEqual(jobs.unit_suite.with, { lane: '${{ matrix.lane }}' });
  assert.equal(jobs.ios_compile.uses, './.github/workflows/ios-compile.yml');
  assert.ok('workflow_call' in workflow('ios-compile').on);
  for (const id of ['unit_suite', 'ios_compile']) {
    assert.equal(jobs[id].needs, 'verify');
    assert.equal(jobs[id].if, undefined);
    assert.equal(jobs[id]['continue-on-error'], undefined);
  }
});

test('every consumer of shard results waits for and counts all shards', () => {
  const { jobs } = workflow('unit-test');
  const shards = SHARDS.map((id) => `mobile_shard_${id}`);
  assert.deepEqual(jobs.unit_tests.needs, ['selection', ...shards, 'unit_packages']);
  const gate = jobs.unit_tests.steps.find((step) => step.run?.includes('require-unit-lanes.sh'));
  for (const id of shards) assert.equal(gate.env[id.toUpperCase()], `\${{ needs.${id}.result }}`);
  assert.equal(gate.env.MOBILE_LANES, '${{ needs.selection.outputs.mobile_lanes }}');
  assert.deepEqual(jobs.mobile_shadow_pilot.needs, ['selection', ...shards]);
  assert.equal(
    jobs.mobile_shadow_pilot.with.shards_succeeded,
    `\${{ needs.selection.outputs.mobile_mode == 'full' && ${shards.map((id) => `needs.${id}.result == 'success'`).join(' && ')} }}`,
  );
  // The comparison command has an older default, so a missing count would accept a partial run.
  assert.equal(
    jobs.mobile_shadow_pilot.with.mobile_mode,
    '${{ needs.selection.outputs.mobile_mode }}',
  );
  const compare = workflow('mobile-shadow-pilot').jobs.pilot.steps.find((step) =>
    step.run?.includes('run-mobile-shadow-pilot.mjs compare'),
  );
  assert.match(compare.run, new RegExp(`--expected-shards ${MOBILE_SHARD_COUNT} `));
  assert.match(compare.run, /run-mobile-selection\.mjs full-evidence/);
  assert.equal(compare.env.MOBILE_MODE, '${{ inputs.mobile_mode }}');
  const suite = readFileSync(join(root, 'scripts/ci/run-test-suite.sh'), 'utf8');
  assert.ok(suite.includes(`mobile-[1-${MOBILE_SHARD_COUNT}])`));
  assert.ok(suite.includes(`"--shard=\${lane#mobile-}/${MOBILE_SHARD_COUNT}"`));
});

test('pull requests never save a map, and only main publishes the missed-failure record', () => {
  const { steps } = workflow('mobile-shadow-pilot').jobs.pilot;
  for (const step of steps.filter(({ uses }) => /^actions\/cache(?:\/save)?@/.test(uses ?? '')))
    assert.match(step.if, /github\.ref == 'refs\/heads\/main'/);
  const record = steps.find((step) => step.with?.name === 'ci-mobile-selection-health');
  assert.equal(record.if, "${{ github.event_name != 'pull_request' }}");
  assert.equal(record.with['if-no-files-found'], 'error');
  const pilot = steps.findIndex((step) =>
    step.run?.includes('run-mobile-shadow-pilot.mjs compare'),
  );
  assert.ok(pilot >= 0);
  assert.ok(!steps.some((step) => step.run?.includes(' observe ')));
  assert.ok(!steps.some((step) => step.with?.name?.includes('mobile-pass-evidence')));
  assert.doesNotMatch(
    readFileSync(join(root, 'scripts/ci/run-test-suite.sh'), 'utf8'),
    /run-mobile-selection\.mjs runtime/,
  );
});
