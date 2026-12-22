import assert from 'node:assert/strict';
import test from 'node:test';
import { workflow } from './fixtures/ios-workflow.mjs';

// The pinned actionlint does not know `background` and `cancel` steps, so `scripts/quality/lint.mjs` ignores
// its "step must run script" diagnostic for this workflow. These rules find what that diagnostic would hide.
const common = ['id', 'if', 'name', 'env', 'timeout-minutes', 'continue-on-error', 'background'];
const forms = {
  run: [...common, 'run', 'shell', 'working-directory'],
  uses: [...common, 'uses', 'with'],
  cancel: ['cancel', 'name'],
};

function stepProblems(jobs) {
  return Object.entries(jobs).flatMap(([job, { steps = [] }]) =>
    steps.flatMap((step, index) => {
      const at = `${job}[${index}]`;
      const [form, ...others] = Object.keys(forms).filter((key) => key in step);
      if (!form || others.length) return [`${at}: exactly one of run, uses, cancel is required`];
      const problems = Object.keys(step)
        .filter((key) => !forms[form].includes(key))
        .map((key) => `${at}: unknown key ${key}`);
      if (typeof step[form] !== 'string' || !step[form].trim())
        problems.push(`${at}: ${form} is empty`);
      const started = steps.slice(0, index).filter((item) => item.background === true);
      if (form === 'cancel' && !started.some((item) => item.id && item.id === step.cancel))
        problems.push(`${at}: cancel has no earlier background step ${step.cancel}`);
      return problems;
    }),
  );
}

const focused = () => workflow('.github/workflows/ios-focused.yml').jobs;

test('every focused workflow step has exactly one valid form', () => {
  const jobs = focused();
  assert.ok(Object.values(jobs).flatMap((job) => job.steps ?? []).length > 20);
  assert.deepEqual(stepProblems(jobs), []);
});

const testStep = (steps) => steps.find((step) => step.run?.includes('run-ios-focused-tests.sh'));
const recorder = (steps) => steps.find((step) => step.background);
const rename = (step, from, to) => {
  step[to] = step[from];
  delete step[from];
};

for (const [name, damage, expected] of [
  ['a step without run', (steps) => delete testStep(steps).run, /exactly one of/],
  ['an empty run', (steps) => (testStep(steps).run = null), /run is empty/],
  ['a misspelled run', (steps) => rename(testStep(steps), 'run', 'rnu'), /exactly one of/],
  ['a misspelled cancel', (steps) => rename(steps.at(-1), 'cancel', 'cancle'), /exactly one of/],
  ['two forms in one step', (steps) => (testStep(steps).uses = './x'), /exactly one of/],
  [
    'a misspelled background',
    (steps) => rename(recorder(steps), 'background', 'backgroud'),
    /unknown key backgroud/,
  ],
  ['an unknown id', (steps) => (steps.at(-1).cancel = 'progres'), /no earlier background step/],
  [
    'a target that is not in the background',
    (steps) => (steps.at(-1).cancel = 'verify'),
    /no earlier background step verify/,
  ],
  [
    'a cancel before its target',
    (steps) => steps.unshift(steps.pop()),
    /no earlier background step/,
  ],
])
  test(`the step rules reject ${name}`, () => {
    const jobs = focused();
    damage(jobs.execution.steps);
    assert.match(stepProblems(jobs).join('\n'), expected);
  });

test('a cancel step cannot name a background step of another job', () => {
  const jobs = focused();
  jobs.completeness.steps.push({ cancel: 'progress' });
  assert.match(stepProblems(jobs).join('\n'), /^completeness\[\d+\]: cancel has no earlier/);
});
