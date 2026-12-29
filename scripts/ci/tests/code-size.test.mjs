import assert from 'node:assert/strict';
import test from 'node:test';
import {
  areaOf,
  budgetProblems,
  countCodeLines,
  parseBudgets,
  renderBudgets,
} from '../code-size.mjs';

test('blank lines and comments do not count in any language', () => {
  const script = '// a\n\nconst a = 1; // b\n/* c\n d\n*/\n{/* e */}\n  /* f */ call();\n';
  assert.equal(countCodeLines(script, 'a.tsx'), 2);
  assert.equal(countCodeLines('# a\n\nrun: b # c\n', 'a.yml'), 1);
  assert.equal(countCodeLines('<!-- a\nb -->\n<c/>\n', 'a.plist'), 1);
  assert.equal(countCodeLines('# Heading\n\nText\n', 'a.md'), 2);
  assert.equal(countCodeLines('{\n  "a": "// b"\n}\n', 'a.json'), 3);
});

test('tests are counted beside the area they belong to', () => {
  for (const [path, area] of [
    ['apps/mobile/App.tsx', 'apps/mobile'],
    ['apps/mobile/e2e/Probe.tsx', 'apps/mobile (tests)'],
    ['apps/mobile/src/diet/Meal.tsx', 'apps/mobile/src/diet'],
    ['apps/mobile/src/diet/__tests__/Meal.test.tsx', 'apps/mobile/src/diet (tests)'],
    ['apps/mobile/src/diet/testSupport/meal.ts', 'apps/mobile/src/diet (tests)'],
    ['apps/mobile/ios/Navigation/Bar.swift', 'apps/mobile/ios'],
    ['apps/mobile/ios/OrotUITests/Bar.swift', 'apps/mobile/ios (tests)'],
    ['packages/rag/src/index.ts', 'packages/rag'],
    ['packages/README.md', 'packages'],
    ['scripts/ci/tests/a.test.mjs', 'scripts (tests)'],
    ['AGENTS.md', 'repository root'],
  ])
    assert.equal(areaOf(path), area, path);
});

test('an area fails only when it exceeds its budget or has none', () => {
  const budgets = new Map([['a', 10]]);
  assert.deepEqual(budgetProblems(new Map([['a', 10]]), budgets), []);
  assert.deepEqual(budgetProblems(new Map([['a', 11]]), budgets), [
    'a: 11 lines exceed the budget of 10 by 1',
  ]);
  assert.deepEqual(budgetProblems(new Map([['b', 1]]), budgets), ['b: 1 lines without a budget']);
});

test('a budget never rises, and a new area needs room elsewhere', () => {
  const previous = new Map([
    ['a', 10],
    ['b', 10],
  ]);
  const check = (budgets) => budgetProblems(new Map(), new Map(budgets), previous);
  assert.deepEqual(check([['a', 9]]), []);
  assert.deepEqual(
    check([
      ['a', 11],
      ['b', 5],
    ]),
    ['a: the budget rose from 10 to 11'],
  );
  assert.deepEqual(
    check([
      ['a', 10],
      ['c', 10],
    ]),
    [],
  );
  assert.deepEqual(check([...previous, ['c', 1]]), ['all areas: the budgets rose from 20 to 21']);
});

test('the written table reads back', () => {
  const areas = new Map([
    ['apps/mobile/src/diet (tests)', 12],
    ['docs', 3],
  ]);
  assert.deepEqual(parseBudgets(renderBudgets(areas, 'Text\n\n| Area | Lines |\n')), areas);
  assert.throws(() => parseBudgets('| `a` | 1 |\n| `a` | 2 |'), /twice/);
});
