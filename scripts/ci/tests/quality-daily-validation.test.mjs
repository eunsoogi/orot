import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const yaml = createRequire(createRequire(import.meta.url).resolve('eslint/package.json'))(
  'js-yaml',
);
const load = (name) => yaml.load(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
const quality = load('code-quality');
const policy = load('policy-check');
const step = (job, text) => job.steps.find((entry) => entry.run?.includes(text));

test('quality and policy checks run completely every day without cancelling a push', () => {
  for (const workflow of [quality, policy]) {
    assert.equal(workflow.on.schedule.length, 1);
    assert.match(workflow.concurrency.group, /'schedule' && github\.run_id/);
  }
  // The line limit and duplication checks compare with a push base, which a schedule lacks.
  const loc = step(quality.jobs.source_loc, 'check-loc.mjs').run;
  const duplicates = step(load('duplication-report').jobs.duplication, 'check-duplication.mjs').run;
  for (const run of [loc, duplicates])
    assert.match(run, /"\$GITHUB_EVENT_NAME" == schedule[^\n]*then\n[^\n]*--all/);
});

test('one repository variable and main results control every narrowed check', () => {
  for (const job of [quality.jobs.inventory, policy.jobs.gate_tests]) {
    const scope = step(job, 'check-scope.mjs');
    assert.equal(scope.env.OROT_FULL_QUALITY_CHECKS, '${{ vars.OROT_FULL_QUALITY_CHECKS }}');
    assert.equal(scope.env.GITHUB_TOKEN, '${{ github.token }}');
    assert.equal(scope['continue-on-error'], undefined);
    assert.deepEqual(job.permissions, { contents: 'read', actions: 'read' });
  }
});

test('global checks and checks that read other files never receive an affected scope', () => {
  const scoped = Object.entries(quality.jobs)
    .filter(([, job]) => job.steps?.some((entry) => entry.with?.scope))
    .map(([id]) => id);
  assert.deepEqual(scoped, [
    'lint_javascript',
    'lint_typescript',
    'lint_swift',
    'lint_objective_c',
    'format_check',
  ]);
  const gate = policy.jobs.gate_tests;
  assert.equal(gate.if, undefined);
  for (const name of [
    'local-model-artifact-policy',
    'native-conversation-route-policy',
    'run-policy-tests',
  ])
    assert.equal(step(gate, name).if, undefined, name);
});

test('input tracing repeats every policy test after the required result is known', () => {
  const audit = policy.jobs.input_audit;
  assert.equal(audit.name, 'Policy test input audit');
  assert.equal(audit.needs, 'gate_tests');
  assert.ok(step(audit, 'audit-policy-inputs.mjs'));
});
