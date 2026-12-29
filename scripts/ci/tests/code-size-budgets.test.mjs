import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseBaseline, parseChange } from '../code-size-budgets.mjs';
import { git } from '../repository-files.mjs';

const TOOL = fileURLToPath(new URL('../code-size.mjs', import.meta.url));
const TESTS = 'packages/meal/tests/a.test.ts';
const RAISE = '| `packages/meal (tests)` | +5 | #12: regression tests of the meal sheet |';
const lines = (count, name = 'a') =>
  Array.from({ length: count }, (_, index) => `${name}(${index});\n`).join('');
const record = (pull, rows, stage) =>
  `# Meal\n\n- Pull request: #${pull}\n${stage ? `- Stage: #${stage}\n` : ''}\n` +
  `| Area | Lines | Reason |\n| --- | ---: | --- |\n${rows}\n`;

/** A repository whose main holds two areas exactly at their budgets of 20 lines. */
function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'code-size-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => git(root, '-c', 'user.name=a', '-c', 'user.email=a@b.invalid', ...args);
  const commit = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      if (text === null) rmSync(join(root, path));
      else writeFileSync(join(root, path), text);
    }
    run('add', '-A');
    run('commit', '-qm', 'change');
  };
  const tool = (...args) => {
    const env = { ...process.env, CODE_SIZE_ROOT: root };
    const { status, stdout, stderr } = spawnSync('node', [TOOL, ...args], {
      env,
      encoding: 'utf8',
    });
    return { status, output: stdout + stderr };
  };
  run('init', '-qb', 'main');
  commit({
    'packages/meal/src/a.ts': lines(20),
    [TESTS]: lines(20),
    'docs/code-size-budgets.md':
      '| Area | Lines |\n| --- | ---: |\n| `packages/meal` | 20 |\n| `packages/meal (tests)` | 20 |\n',
  });
  return {
    root,
    run,
    commit,
    tool,
    /** Make a branch from main, or from the commit that is given. */
    branch(name, files, from = 'main') {
      run('checkout', '-qb', name, from);
      commit(files);
    },
    /** Judge a branch the way the workflow does: merged onto main, compared with its first parent. */
    judge(name, pull = '7') {
      run('checkout', '-q', '--detach', 'main');
      run('merge', '-q', '--no-ff', '--no-edit', name);
      return tool('check', '--base', 'HEAD^1', '--pr', pull);
    },
    merge(name) {
      run('checkout', '-q', 'main');
      run('merge', '-q', '--no-ff', '--no-edit', name);
    },
  };
}
const change = (name) => `docs/code-size-changes/${name}.md`;
const passes = ({ status, output }, ...patterns) => {
  assert.equal(status, 0, output);
  for (const pattern of patterns) assert.match(output, pattern);
};
const fails = ({ status, output }, pattern) => {
  assert.equal(status, 1, output);
  assert.match(output, pattern);
};

test('growth beyond a budget passes with a reason and fails without one', (t) => {
  const repo = repository(t);
  repo.branch('bare', { [TESTS]: lines(25) });
  fails(repo.judge('bare'), /meal \(tests\): .*adds 5 lines, 5 beyond .* no stated reason/);
  repo.branch('stated', { [TESTS]: lines(25), [change('meal')]: record(7, RAISE) });
  passes(repo.judge('stated'), /meal \(tests\): raised by 5, #12: regression tests of the meal/);
  fails(repo.judge('stated', '8'), /names #7, but this is pull request #8/);
});

test('a raise is neither larger than the growth nor smaller than the need', (t) => {
  const repo = repository(t);
  repo.branch('large', { [TESTS]: lines(24), [change('meal')]: record(7, RAISE) });
  fails(repo.judge('large'), /raised by 5, but this pull request adds 4 lines/);
  repo.branch('small', { [TESTS]: lines(26), [change('meal')]: record(7, RAISE) });
  fails(repo.judge('small'), /adds 6 lines, 6 beyond .* a reason for only 5/);
});

test('growth inside a budget needs no reason, except in a stage', (t) => {
  const repo = repository(t);
  repo.branch('smaller', { [TESTS]: lines(12) });
  passes(repo.judge('smaller'), /add "--stage <issue>" to the draft/);
  repo.merge('smaller');
  repo.branch('inside', { [TESTS]: lines(20) });
  passes(repo.judge('inside'), /changes the total by 8 to 40 lines/);
  const rows = record(7, '| `packages/meal` | -9 | #30: unused code |', 30);
  repo.branch('stage', {
    [TESTS]: lines(13),
    'packages/meal/src/a.ts': lines(11),
    [change('meal')]: rows,
  });
  fails(repo.judge('stage'), /a stage states the moved code of every area that grows \(\+1\)/);
});

test('lines that only main gained never fail a pull request', (t) => {
  const repo = repository(t);
  repo.branch('fix', { 'packages/meal/src/a.ts': lines(20, 'b') });
  repo.branch('raise', { [TESTS]: lines(25), [change('meal')]: record(7, RAISE) }, 'main');
  // Main goes over a budget without a record, for example by a merge whose checks were old.
  repo.run('checkout', '-q', 'main');
  repo.commit({ 'packages/meal/tests/b.test.ts': lines(9), 'packages/new/src/a.ts': lines(3) });
  passes(repo.judge('fix', '6'), /changes the total by 0 to 52 lines/);
  passes(repo.judge('raise'), /raised by 5/);
  passes(repo.tool('check'));
});

test('two pull requests that raise one area merge in any order without a conflict', (t) => {
  const repo = repository(t);
  const other = { 'packages/meal/tests/b.test.ts': lines(3) };
  repo.branch('first', { [TESTS]: lines(25), [change('meal')]: record(7, RAISE) });
  repo.branch('second', { ...other, [change('soup')]: record(8, RAISE.replace('5', '3')) });
  repo.merge('first');
  passes(repo.judge('second', '8'), /raised by 3/);
  repo.merge('second');
  const { output } = repo.tool('report');
  assert.match(output, /^ +40 {2}baseline total\n +48 {2}current total/m);
  assert.match(output, /^ +0 {2}lines by which .*\n +8 {2}lines added .*\n +0 {2}lines above/m);
  assert.match(output, /\+5 {2}packages\/meal \(tests\), PR #7, #12: regression tests of the meal/);
});

test('a stage lowers the total and every smaller area, and states what it moved', (t) => {
  const repo = repository(t);
  const moved = { 'packages/meal/src/a.ts': lines(5), [TESTS]: lines(24) };
  const rows = ['| `packages/meal` | -15 | #30: unused code |', RAISE.replace('5', '4')];
  const state = (...kept) => ({ [change('meal')]: record(7, kept.join('\n'), 30) });
  repo.branch('whole', { ...moved, ...state(...rows) });
  passes(repo.judge('whole'), /meal: lowered by 15/, /raised by 4/, /total by -11 to 29/);
  repo.branch('high', { ...moved, ...state(rows[1]) });
  fails(repo.judge('high'), /packages\/meal: lower the budget of 20 to the new size 5/);
  repo.branch('silent', { ...moved, ...state(rows[0]) });
  fails(repo.judge('silent'), /adds 4 lines, 4 beyond the budget of 20, with no stated reason/);
  repo.branch('grown', { [TESTS]: lines(24), ...state(rows[1]) });
  fails(repo.judge('grown'), /a stage lowers the total, now 40 to 44/);
  repo.merge('whole');
  assert.match(repo.tool('report').output, /^ +15 {2}lines by which .*\n +4 {2}lines added/m);
  // The lowered budget holds: the removed lines cannot come back without a reason.
  repo.branch('back', { 'packages/meal/src/a.ts': lines(6) });
  fails(repo.judge('back'), /1 beyond the budget of 5/);
});

test('the baseline and merged records stay as they are', (t) => {
  const repo = repository(t);
  repo.branch('raise', { [TESTS]: lines(25), [change('meal')]: record(7, RAISE) });
  repo.merge('raise');
  const baseline = readFileSync(join(repo.root, 'docs/code-size-budgets.md'), 'utf8');
  repo.branch('table', { 'docs/code-size-budgets.md': baseline.replaceAll('20', '99') });
  fails(repo.judge('table', '9'), /the baseline stays as merged/);
  repo.branch('edit', { [change('meal')]: record(7, RAISE.replace('5', '6')) });
  fails(repo.judge('edit', '9'), /a merged record stays as it is/);
  repo.branch('removal', { [change('meal')]: null });
  fails(repo.judge('removal', '9'), /a merged record stays; add your own/);
});

test('the draft lists the needed rows and keeps reasons that are already written', (t) => {
  const repo = repository(t);
  repo.branch('fix', { [TESTS]: lines(25), 'packages/new/src/a.ts': lines(2) });
  const draft = () => repo.tool('draft', 'meal-sheet', '--pr', '7', '--base', 'main');
  passes(draft(), /lists 2 areas/);
  const path = join(repo.root, change('meal-sheet'));
  fails(repo.tool('check', '--base', 'main'), /needs a reason such as/);
  const written = readFileSync(path, 'utf8').replaceAll(/#0: .* \|/g, '#12: meal sheet |');
  repo.commit({ [change('meal-sheet')]: written, [TESTS]: lines(26) });
  passes(draft());
  assert.match(
    readFileSync(path, 'utf8'),
    /\| `packages\/meal \(tests\)` \| \+6 \| #12: meal sheet/,
  );
  passes(repo.tool('check', '--base', 'main', '--pr', '7'), /packages\/new: raised by 2/);
});

test('a record or table that cannot be read fails with its place', () => {
  const read = (rows) => () => parseChange('a.md', record(7, rows));
  assert.throws(read('| `docs` | 5 | #1: guide |'), /a\.md: write "\| `area` \| \+lines/);
  assert.throws(read('| `docs` | +5 | guide |'), /docs needs a reason/);
  assert.throws(read(`${RAISE}\n${RAISE}`), /listed twice/);
  assert.throws(() => parseChange('a.md', RAISE), /name the pull request/);
  assert.throws(() => parseBaseline('| `a` | 1 |\n| `a` | 2 |'), /twice/);
});
