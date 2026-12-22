import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  auditInputs,
  formatRows,
  relevantInputs,
  summarizeInputs,
} from '../audit-policy-inputs.mjs';
import {
  decodeTraceString,
  parseTraceLine,
  readTraces,
  UNATTRIBUTED,
} from '../policy-input-trace.mjs';
import { parseCatalogue } from '../policy-test-inputs.mjs';

const root = '/work/orot';
const name = 'scripts/ci/tests/sample.test.mjs';
const reads = (files = [], lists = [], directories = []) => ({
  files: new Set(files),
  lists: new Set(lists),
  directories: new Set(directories),
});

test('system calls resolve against the calling directory and descriptors', () => {
  const parse = (line) => parseTraceLine(line, '/work/orot/apps');
  assert.deepEqual(
    parse(
      'openat(AT_FDCWD</work/orot>, "docs/a.md", O_RDONLY|O_CLOEXEC) = 3</work/orot/docs/b.md>',
    ),
    { kind: 'read', paths: ['/work/orot/docs/a.md', '/work/orot/docs/b.md'] },
  );
  // A failed lookup is an input because adding the file changes its result.
  assert.deepEqual(parse('access("mobile/new.ts", F_OK) = -1 ENOENT (No such file or directory)'), {
    kind: 'read',
    paths: ['/work/orot/apps/mobile/new.ts'],
  });
  assert.deepEqual(parse('getdents64(17</work/orot/docs>, 0x1 /* 3 entries */, 32768) = 80'), {
    kind: 'list',
    paths: ['/work/orot/docs'],
  });
  assert.equal(
    parse('statx(AT_FDCWD</work>, "/work/orot/apps", 0, STATX_ALL, {stx_mode=S_IFDIR|0755}) = 0')
      .kind,
    'directory',
  );
  assert.equal(
    parse('openat(AT_FDCWD</work>, "/tmp/out", O_WRONLY|O_CREAT, 0666) = 3</tmp/out>'),
    null,
  );
  assert.equal(parse('mkdir("/tmp/x", 0777) = 0'), null);
  assert.deepEqual(parse('clone3({flags=CLONE_VM, exit_signal=SIGCHLD}, 88) = 42'), {
    kind: 'process',
    pid: '42',
  });
  assert.equal(decodeTraceString('\\352\\260\\200 \\"a\\"'), '가 "a"');
});

test('reads by nested programs belong to the test that started them', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-policy-trace-'));
  const trace = (pid, lines) => writeFileSync(join(directory, `trace.${pid}`), lines.join('\n'));
  try {
    trace(10, [
      `execve("/bin/node", ["node", "--test", "${name}", "scripts/ci/tests/other.test.mjs"], 0x1) = 0`,
      'openat(AT_FDCWD</work/orot>, "docs/runner.md", O_RDONLY) = 3</work/orot/docs/runner.md>',
      'clone(child_stack=NULL, flags=CLONE_VFORK|SIGCHLD) = 11',
    ]);
    trace(11, [
      `execve("/bin/node", ["node", "/work/orot/${name}"], 0x1) = 0`,
      'chdir("apps") = 0',
      'vfork() = 12',
    ]);
    trace(12, [
      'execve("/bin/sh", ["sh", "-c", "cat mobile/a.ts"], 0x1) = 0',
      'openat(AT_FDCWD</work/orot/apps>, "mobile/a.ts", O_RDONLY) = 3</work/orot/apps/mobile/a.ts>',
      'openat(AT_FDCWD</work/orot/apps>, "/etc/passwd", O_RDONLY) = 3</etc/passwd>',
    ]);
    // The parent of this process never recorded its creation.
    trace(99, ['openat(AT_FDCWD</work/orot>, "docs/orphan.md", O_RDONLY) = -1 ENOENT']);
    const result = readTraces(directory, root, 10);
    assert.deepEqual([...result.keys()], [name, UNATTRIBUTED]);
    assert.ok(result.get(name).files.has('apps/mobile/a.ts'));
    assert.ok(!result.get(name).files.has('docs/runner.md'));
    assert.deepEqual([...result.get(UNATTRIBUTED).files], ['docs/orphan.md']);
    const { problems } = auditInputs([], result, new Map());
    assert.deepEqual(problems, [`${UNATTRIBUTED}: docs/orphan.md`]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('only inputs that can change without a complete run need a declaration', () => {
  const inputs = relevantInputs(
    reads(
      [
        'scripts/ci/a.mjs',
        'package.json',
        'apps/mobile/node_modules/x/index.js',
        'apps/mobile/a.ts',
      ],
      ['docs', 'scripts/ci', 'apps/mobile/node_modules'],
      ['apps', 'apps/mobile', 'packages/eval'],
    ),
  );
  // A bare directory name is a probe of the directory, not a file that can be edited.
  assert.deepEqual(relevantInputs(reads(['apps/mobile', 'apps/mobile/a.ts'])).inputs, [
    'apps/mobile/a.ts',
  ]);
  assert.deepEqual(inputs, {
    always: null,
    inputs: ['apps/mobile/a.ts', 'docs/**', 'packages/eval/**'],
  });
  assert.match(relevantInputs(reads(['.git/index'])).always, /Git tree/);
  assert.match(relevantInputs(reads([], ['.'])).always, /repository root/);
});

test('long input lists widen to directories without losing an input', () => {
  const inputs = Array.from(
    { length: 30 },
    (_, index) => `apps/mobile/src/area${index % 3}/f${index}.ts`,
  );
  const summary = summarizeInputs([...inputs, 'docs/a.md']);
  assert.deepEqual(summary, [
    'apps/mobile/src/area0/**',
    'apps/mobile/src/area1/**',
    'apps/mobile/src/area2/**',
    'docs/a.md',
  ]);
});

test('the audit reports undeclared inputs and accepts unconditional or undeclared tests', () => {
  const observed = new Map([[name, reads(['apps/mobile/a.ts', 'docs/a.md'])]]);
  const audit = (inputs) =>
    auditInputs([name], observed, parseCatalogue(`| \`${name}\` | ${inputs} |`));
  assert.deepEqual(audit('`docs/**`').problems, [`${name}: undeclared input apps/mobile/a.ts`]);
  assert.deepEqual(audit('`docs/a.md`, `apps/mobile/**`').problems, []);
  assert.deepEqual(audit('`always`').problems, []);
  assert.equal(audit('`tools`').problems.length, 2);
  assert.deepEqual(auditInputs([name], observed, new Map()).problems, []);
  assert.match(auditInputs([name], new Map(), new Map()).problems[0], /no trace was recorded/);
  // The proposed rows can replace the catalogue directly.
  const { rows } = audit('`tools`');
  assert.deepEqual(parseCatalogue(formatRows(rows)).get(name), ['apps/mobile/a.ts', 'docs/a.md']);
});
