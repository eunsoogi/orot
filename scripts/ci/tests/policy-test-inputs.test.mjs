import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { isNarrowablePath } from '../check-scope.mjs';
import {
  ALWAYS,
  listPolicyTests,
  loadCatalogue,
  parseCatalogue,
  selectPolicyTests,
  TOOLS_ONLY,
} from '../policy-test-inputs.mjs';
import { policyTestPlan } from '../run-policy-tests.mjs';

const [base, head] = ['a'.repeat(40), 'b'.repeat(40)];
const payload = {
  repository: { default_branch: 'main' },
  pull_request: { base: { ref: 'main', sha: base }, head: { sha: head } },
};
const named = (name) => `scripts/ci/tests/${name}.test.mjs`;
const tests = ['whole', 'new', 'tools', 'file', 'tree'].map(named);
const catalogue = parseCatalogue(
  [
    `| \`${named('whole')}\` | \`always\` |`,
    `| \`${named('tools')}\` | \`tools\` |`,
    `| \`${named('file')}\` | \`apps/mobile/ios/Info.plist\`, \`docs/guide.md\` |`,
    `| \`${named('tree')}\` | \`apps/mobile/src/i18n/**\` |`,
  ].join('\n'),
);
const plan = (output, options = {}) =>
  policyTestPlan({
    affected: true,
    eventName: 'pull_request',
    payload,
    tests,
    readCatalogue: () => catalogue,
    runDiff: () => output,
    ...options,
  });
const unconditional = [named('new'), named('whole')];

test('undeclared and repository-wide tests run for every change', () => {
  const result = plan('M\0packages/eval/src/a.ts\0');
  assert.equal(result.mode, 'affected');
  assert.deepEqual(result.tests, unconditional);
  assert.deepEqual(result.unaffected, [named('tools'), named('file'), named('tree')]);
});

test('edited, added, deleted and renamed inputs run each test that reads them', () => {
  for (const [output, expected] of [
    ['M\0docs/guide.md\0', 'file'],
    ['D\0apps/mobile/ios/Info.plist\0', 'file'],
    ['A\0apps/mobile/src/i18n/new/copy.ts\0', 'tree'],
    ['R100\0apps/mobile/src/i18n/a.ts\0apps/mobile/src/b.ts\0', 'tree'],
    ['R100\0apps/mobile/src/b.ts\0apps/mobile/src/i18n/a.ts\0', 'tree'],
  ])
    assert.deepEqual(plan(output).tests, [...unconditional, named(expected)].sort(), output);
  // A sibling with the same prefix is not inside the declared directory.
  assert.deepEqual(plan('M\0apps/mobile/src/i18nOther.ts\0').tests, unconditional);
});

test('every unusable scope or catalogue runs all tests', () => {
  const changed = 'M\0docs/guide.md\0';
  for (const result of [
    plan(changed, { affected: false }),
    plan(changed, { eventName: 'push' }),
    plan(changed, { eventName: 'schedule' }),
    plan('M\0docs/guide.md'),
    plan(''),
    plan('M\0docs/guide.md\0M\0scripts/ci/check-loc.mjs\0'),
    plan(changed, { readCatalogue: () => parseCatalogue('') }),
  ]) {
    assert.equal(result.mode, 'full');
    assert.deepEqual(result.tests, tests);
  }
});

test('malformed catalogue rows are rejected', () => {
  const row = (name, inputs) => `| \`${name}\` | ${inputs} |`;
  for (const source of [
    row('scripts/ci/tests/a.mjs', '`tools`'),
    row(named('a'), ''),
    row(named('a'), '`tools`, `docs/a.md`'),
    row(named('a'), '`apps/*/src`'),
    row(named('a'), '`/apps`'),
    `${row(named('a'), '`tools`')}\n${row(named('a'), '`always`')}`,
    'no table',
  ])
    assert.throws(() => parseCatalogue(source), Error, source);
});

test('the repository catalogue lists existing tests and inputs that can be narrowed', () => {
  const current = new Set(listPolicyTests());
  for (const [name, inputs] of loadCatalogue()) {
    // A deleted test needs its row removed so that a later test cannot inherit the declaration.
    assert.ok(current.has(name), `Remove the row of a missing policy test: ${name}`);
    if ([ALWAYS, TOOLS_ONLY].includes(inputs[0])) continue;
    for (const input of inputs)
      assert.ok(isNarrowablePath(input.replace(/\*\*$/, 'x')), `${name}: ${input}`);
  }
  assert.ok(existsSync('docs/policy-test-inputs.md'));
});

test('a changed input of a declared test selects that test from the repository catalogue', () => {
  const live = loadCatalogue();
  for (const [name, inputs] of live) {
    if ([ALWAYS, TOOLS_ONLY].includes(inputs[0])) continue;
    for (const input of inputs) {
      const { affected } = selectPolicyTests([name], live, [
        input.replace(/\*\*$/, 'deep/file.ts'),
      ]);
      assert.deepEqual(affected, [name], input);
    }
  }
});

test('tests of source-wide rules run for any app source change', () => {
  const live = loadCatalogue();
  const scope = 'scripts/quality/tests/shared-module-scope.test.mjs';
  const observers = named('screen-lifecycle-observers');
  const rules = ['shared-date-rules', 'shared-module-rules'].map(
    (name) => `scripts/quality/tests/${name}.test.mjs`,
  );
  // Rule fixtures read only the plugin and its configuration, which force a complete run.
  for (const name of rules) assert.deepEqual(live.get(name), [TOOLS_ONLY], name);
  for (const output of [
    'A\0apps/mobile/src/calendar/newDate.ts\0',
    'D\0apps/mobile/src/ui/confirmDialog.ts\0',
    'R100\0apps/mobile/src/ui/a.ts\0packages/eval/src/a.ts\0',
  ]) {
    const result = plan(output, { tests: [scope, observers, ...rules], readCatalogue: () => live });
    assert.equal(result.mode, 'affected');
    assert.deepEqual(result.tests.toSorted(), [observers, scope].sort(), output);
  }
  for (const path of ['.eslintrc.js', 'eslint/eslint-plugin-orot-design/lib/moduleAccess.js'])
    assert.equal(plan(`M\0apps/mobile/${path}\0`).mode, 'full', path);
});
