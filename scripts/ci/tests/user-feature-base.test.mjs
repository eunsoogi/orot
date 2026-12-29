import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { judge, mainLosses } from '../user-feature-base.mjs';
import { readRecords } from '../user-features.mjs';
import { git } from '../repository-files.mjs';

const TOOL = fileURLToPath(new URL('../user-features.mjs', import.meta.url));
const SOURCE = 'apps/mobile/src';
const RECORD = (stage) =>
  `# Diet\n\n- Pull request: #7\n${stage}\n| Area | Lines | Reason |\n| --- | ---: | --- |\n| \`docs\` | +1 | #30: a |\n`;

const table = (header, rows) => `| ${header} | Shown by |\n| --- | --- |\n${rows.join('\n')}\n`;
const list = (...keys) =>
  [
    table('Screen', ['| `diet` | `a.test` |', '| `root home` | none |']),
    table('Action', ['| `diet › button › Add` | `a.test` |']),
    table(
      'Text key',
      keys.map((key) => `| \`${key}\` | none |`),
    ),
  ].join('\n');
const catalog = (...keys) =>
  `export const ko = { ${keys.map((key) => `'${key}': 'Text'`).join(', ')} };\n`;

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'user-feature-base-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  return { root, write };
}

/** A small app whose main matches its list, and the command that judges a branch of it. */
function app(t) {
  const { root, write } = folder(t);
  const run = (...args) => git(root, '-c', 'user.name=a', '-c', 'user.email=a@b.invalid', ...args);
  const commit = (files, subject = 'change') => {
    write(files);
    run('add', '-A');
    run('commit', '-qm', subject);
  };
  run('init', '-qb', 'main');
  commit({
    'a.test': '',
    [`${SOURCE}/routes/appNavigationRoute.ts`]: "export type AppNavigationRoute = 'root' | 'diet';",
    [`${SOURCE}/navigation/rootTabs.ts`]:
      "export const rootTabs = [\n  {\n    id: 'home',\n  },\n];",
    [`${SOURCE}/i18n/ko.ts`]: catalog('diet.add', 'diet.old'),
    'docs/user-features.md': list('diet.add', 'diet.old'),
  });
  const check = (...args) => {
    const { status, stdout, stderr } = spawnSync('node', [TOOL, 'check-source', ...args], {
      env: { ...process.env, USER_FEATURES_ROOT: root },
      encoding: 'utf8',
    });
    return { status, output: stdout + stderr };
  };
  return { run, commit, check };
}

test('a pull request fails for its own mismatch and warns of one that main has', (t) => {
  const { run, commit, check } = app(t);
  assert.equal(check().status, 0);
  // Main loses a key by a merge that did not update the list.
  commit({ [`${SOURCE}/i18n/ko.ts`]: catalog('diet.add') }, 'fix(diet): drop a text (#41)');
  const onMain = check();
  assert.equal(onMain.status, 1);
  assert.match(onMain.output, /diet\.old is listed but was removed \(since "fix\(diet\).*\(#41\)"/);

  run('checkout', '-qb', 'unrelated');
  commit({ 'README.md': 'a' });
  const unrelated = check('--base', 'main');
  assert.equal(unrelated.status, 0, unrelated.output);
  assert.match(unrelated.output, /::warning::.*main already has .*diet\.old .*\(#41\)/);

  commit({ [`${SOURCE}/i18n/ko.ts`]: catalog('diet.new') });
  const own = check('--base', 'main');
  assert.equal(own.status, 1);
  assert.match(own.output, /^User features: texts: diet\.new is missing from the list$/m);
  assert.match(own.output, /^User features: texts: diet\.add is listed but was removed$/m);

  // A stage pull request does not merge before main is repaired.
  run('checkout', '-qb', 'stage', 'unrelated~1');
  commit({ 'docs/code-size-changes/diet.md': RECORD('- Stage: #30\n') });
  const stage = check('--base', 'main');
  assert.equal(stage.status, 1);
  assert.match(stage.output, /^User features: texts: diet\.old is listed but was removed/m);
});

test('an item that main lost warns a pull request, and fails main and a stage', () => {
  const known = new Map([['a', '']]);
  const problems = ['a', 'b'];
  assert.deepEqual(judge(problems, { base: 'c', stage: null, known }), {
    failures: ['b'],
    warnings: ['a'],
  });
  for (const run of [{ base: 'c', stage: '30' }, { base: undefined }])
    assert.deepEqual(judge(problems, { ...run, known }).failures, problems);
});

test('the losses of main come from its newest finished run that the base contains', async () => {
  const runs = [
    { id: 5, status: 'in_progress', head_sha: 'base' },
    { id: 4, status: 'completed', head_sha: 'later' },
    { id: 3, status: 'completed', head_sha: 'without tests' },
    { id: 2, status: 'completed', head_sha: 'base' },
    { id: 1, status: 'completed', head_sha: 'base' },
  ].map((run) => ({ ...run, run_attempt: 1 }));
  const reader = {
    mainRuns: async () => runs,
    isAncestor: (sha) => sha !== 'later',
    artifact: async ({ id }, name) => (id === 3 ? null : { item: name }),
  };
  assert.deepEqual([...(await mainLosses('base', reader))], [['item', 'ci-user-features-2-1']]);
  assert.equal(await mainLosses('base', { ...reader, mainRuns: async () => [] }), null);
});

test('a lane that ran again leaves out the records of its earlier attempt', (t) => {
  const { root, write } = folder(t);
  const record = (testFile) => JSON.stringify({ testFile, actions: [testFile] });
  write({
    'ci-mobile-1-99-1/user-features/features-1.ndjson': record('failed'),
    'ci-mobile-1-99-2/user-features/features-1.ndjson': record('again'),
    'ci-mobile-2-99-1/user-features/features-1.ndjson': record('kept'),
  });
  const names = readRecords(root, (action) => action).map(({ testFile }) => testFile);
  assert.deepEqual(names.sort(), ['again', 'kept']);
});
