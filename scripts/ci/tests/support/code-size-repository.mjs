import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from '../../repository-files.mjs';

const TOOL = fileURLToPath(new URL('../../code-size.mjs', import.meta.url));
export const TESTS = 'packages/meal/tests/a.test.ts';
export const RAISE = '| `packages/meal (tests)` | +5 | #12: regression tests of the meal sheet |';
/** Source text with the given number of code lines. */
export const lines = (count, name = 'a') =>
  Array.from({ length: count }, (_, index) => `${name}(${index});\n`).join('');
/** The record file of a pull request. */
export const record = (pull, rows, stage) =>
  `# Meal\n\n- Pull request: #${pull}\n${stage ? `- Stage: #${stage}\n` : ''}\n` +
  `| Area | Lines | Reason |\n| --- | ---: | --- |\n${rows}\n`;

/** A repository whose main holds two areas exactly at their budgets of 20 lines. */
export function repository(t) {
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
export const change = (name) => `docs/code-size-changes/${name}.md`;
export const passes = ({ status, output }, ...patterns) => {
  assert.equal(status, 0, output);
  for (const pattern of patterns) assert.match(output, pattern);
};
export const fails = ({ status, output }, pattern) => {
  assert.equal(status, 1, output);
  assert.match(output, pattern);
};
