import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  change,
  fails,
  lines,
  passes,
  RAISE,
  record,
  repository,
  TESTS,
} from './support/code-size-repository.mjs';

const PRODUCT = 'packages/meal/src/a.ts';
const table = (header, rows) => `| ${header} | Shown by |\n| --- | --- |\n${rows}\n`;
const list = (texts) =>
  [
    table('Screen', '| `diet` | `a.test` |'),
    table('Action', '| `diet › button › Add` | `a.test` |'),
    table('Text key', texts),
  ].join('\n');
const TEXTS = '| `diet.add` | `a.test` |\n| `diet.old` | `a.test` |';
const LIST = 'docs/user-features.md';

test('a budget is lowered to the new size at most', (t) => {
  const repo = repository(t);
  const lowered = (by, stage) =>
    record(7, `| \`packages/meal\` | -${by} | #30: unused code |`, stage);
  repo.branch('low', { [PRODUCT]: lines(19), [change('meal')]: lowered(20) });
  fails(repo.judge('low'), /packages\/meal: states -20, but needs 0/);
  repo.branch('stage', { [PRODUCT]: lines(19), [change('meal')]: lowered(20, 30) });
  fails(repo.judge('stage'), /packages\/meal: states -20, but needs -1/);
  repo.branch('exact', { [PRODUCT]: lines(19), [change('meal')]: lowered(1) });
  passes(repo.judge('exact'), /packages\/meal: lowered by 1, #30: unused code/);
});

test('a raise covers only lines beyond the budget, and a stage states all growth', (t) => {
  const repo = repository(t);
  repo.branch('smaller', { [TESTS]: lines(10) });
  repo.merge('smaller');
  repo.branch('spare', { [TESTS]: lines(15), [change('meal')]: record(7, RAISE) });
  fails(repo.judge('spare'), /states \+5, but needs 0: .* 0 beyond the budget of 20/);
  const stage = (by) =>
    record(
      7,
      `| \`packages/meal\` | -15 | #30: unused code |\n${RAISE.replace('+5', `+${by}`)}`,
      30,
    );
  repo.branch('few', { [PRODUCT]: lines(5), [TESTS]: lines(22), [change('meal')]: stage(2) });
  fails(repo.judge('few'), /states \+2, but needs \+12/);
  repo.branch('all', { [PRODUCT]: lines(5), [TESTS]: lines(22), [change('meal')]: stage(12) });
  passes(repo.judge('all'), /raised by 12/);
});

test('a record names real issues and holds nothing but its rows', (t) => {
  const repo = repository(t);
  const judge = (name, text, path = change('meal')) => {
    repo.branch(name, { [TESTS]: lines(25), [path]: text });
    return repo.judge(name);
  };
  const hint = /Never delete a test for this/;
  fails(judge('zero', record(7, RAISE.replace('#12', '#0'))), /needs a reason such as/);
  fails(judge('stage', record(7, RAISE).replace('\n\n|', '\n- Stage: #0\n\n|')), /line 4 is not/);
  const prose = judge('prose', `${record(7, RAISE)}\n${lines(3)}`);
  fails(prose, /meal\.md: line 9 is not a title, .*: a\(0\);/);
  fails(prose, hint);
  assert.doesNotMatch(prose.output, /at .*\.mjs:\d+/);
  const folder = 'docs/code-size-changes/';
  fails(judge('nested', record(7, RAISE), `${folder}old/meal.md`), /with no stated reason/);
  fails(judge('script', record(7, RAISE), `${folder}meal.mjs`), /with no stated reason/);
  const padded = record(7, RAISE.replace('| +5 |', '  |   +5 |').replace('sheet', 'a | b'));
  passes(judge('padded', padded.replaceAll('\n', '\r\n')), /raised by 5, #12: .* a \| b/);
});

test('any edit of a merged record fails, and a draft never takes its name', (t) => {
  const repo = repository(t);
  repo.branch('raise', { [TESTS]: lines(25), [change('meal')]: record(7, RAISE) });
  repo.merge('raise');
  repo.branch('edit', { [change('meal')]: record(7, RAISE, 99) });
  fails(repo.judge('edit', '9'), /a merged record stays as it is/);
  const guide = readFileSync(join(repo.root, 'docs/code-size-budgets.md'), 'utf8');
  repo.branch('guide', { 'docs/code-size-budgets.md': `${guide}\n${lines(5)}` });
  fails(repo.judge('guide', '9'), /docs: .* by \+5 to 7, 5 beyond the budget of 0/);
  fails(repo.tool('draft', 'meal', '--pr', '9', '--base', 'main'), /merged pull request; choose/);
});

test('an item leaves the list or loses its test only with a reason', (t) => {
  const repo = repository(t);
  repo.commit({ [LIST]: list(TEXTS) });
  const fewer = list('| `diet.add` | none |');
  repo.branch('bare', { [LIST]: fewer });
  const bare = repo.judge('bare');
  fails(bare, /texts: diet\.old: was removed from the list, with no stated reason/);
  fails(bare, /texts: diet\.add: no longer names a test, with no stated reason/);
  repo.run('checkout', '-q', 'bare');
  const reason = '#12: the notice was replaced';
  passes(
    repo.tool('draft', 'notice-2', '--pr', '7', '--base', 'main', '--reason', reason),
    /0 areas and 2 items/,
  );
  repo.commit({});
  passes(
    repo.judge('bare'),
    /texts: diet\.old: removed, #12: the notice was replaced/,
    /texts: diet\.add: none, #12: the notice was replaced/,
  );
  const row = `| \`texts: diet.none\` | removed | ${reason} |`;
  repo.branch('extra', { [change('extra')]: record(7, row) });
  fails(repo.judge('extra'), /texts: diet\.none: this pull request does not change it this way/);
  repo.branch('stage', {
    [LIST]: fewer,
    [PRODUCT]: lines(19),
    [change('notice')]: record(
      7,
      `| \`packages/meal\` | -1 | #30: old |\n| \`texts: diet.old\` | removed | ${reason} |\n` +
        `| \`texts: diet.add\` | none | ${reason} |`,
      30,
    ),
  });
  const stage = repo.judge('stage');
  fails(stage, /texts: diet\.add: a stage keeps a test that shows it/);
  assert.doesNotMatch(stage.output, /diet\.old: was removed/);
});
