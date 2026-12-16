import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { baselineEntry } from '../duplication-policy.mjs';
import { withWorkspace, write } from './support/runtime-test-import-workspace.mjs';

const checker = fileURLToPath(new URL('../check-duplication.mjs', import.meta.url));
const config = readFileSync('.jscpd.json', 'utf8');
const policy = 'docs/duplication-baseline.md';
const original = 'packages/domain/src/original.ts';
const copy = 'apps/mobile/src/복사 본.tsx';
// Eight statements with eight tokens each, plus three two-token additions.
const block = Array.from(
  { length: 8 },
  (_, i) => `const value${i} = call(${i}${i < 3 ? ' + 1' : ''});`,
).join('\n');

function repository(files, check) {
  withWorkspace((root) => {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const put = (path, text) => write(root, path, text);
    function commit() {
      git('add', '--all');
      git('commit', '--quiet', '-m', 'synthetic duplication policy fixture');
      return git('rev-parse', 'HEAD');
    }
    git('init', '--quiet');
    git('config', 'user.email', 'duplication@example.invalid');
    git('config', 'user.name', 'Duplication policy fixture');
    put('.jscpd.json', config);
    put('.gitignore', 'artifacts/\n');
    for (const [path, text] of Object.entries(files)) put(path, text);
    const base = commit();
    const output = join(root, 'artifacts/duplication');
    const read = (name) => JSON.parse(readFileSync(join(output, name), 'utf8'));
    function run(status, ...args) {
      const result = spawnSync(process.execPath, [checker, ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, DUPLICATION_OUTPUT: output },
      });
      assert.equal(result.status, status, result.stdout + result.stderr);
      return result.stderr;
    }
    check({ root, base, put, commit, read, run });
  });
}

test('a committed 8-line, 70-token copy of an untouched source fails with both ranges', () => {
  repository({ [original]: block, [policy]: '' }, ({ base, commit, read, run, put }) => {
    put(copy, block);
    commit();
    assert.match(run(1, '--base', base), /New duplicate:/);
    const report = read('jscpd-report.json');
    assert.equal(report.duplicates.length, 1);
    assert.equal(report.duplicates[0].tokens, 70);
    assert.deepEqual(read('scope.json').locations, [
      [
        { path: original, start: 1, end: 8 },
        { path: copy, start: 1, end: 8 },
      ],
    ]);
    assert.match(run(1, '--all'), /New duplicate:/);
  });
});

test('changed-file selection includes untracked files and rename destinations, not deletions', () => {
  repository({ [original]: block, 'old.test.ts': block }, ({ root, base, run, put, commit }) => {
    put(copy, block);
    assert.match(run(1, '--base', base), /New duplicate:/);
    rmSync(join(root, copy));
    renameSync(join(root, 'old.test.ts'), join(root, copy));
    commit();
    assert.match(run(1, '--base', base), /New duplicate:/);
    rmSync(join(root, original));
    run(0, '--base', base);
  });
});

test('unrelated changes pass but --all audits untouched pairs against the policy', () => {
  repository({ [original]: block, [copy]: block, [policy]: '' }, ({ base, put, read, run }) => {
    put('apps/mobile/src/other.ts', 'export const onlyHere = true;');
    run(0, '--base', base);
    assert.equal(read('jscpd-report.json').duplicates.length, 1);
    assert.deepEqual(read('scope.json').locations, []);
    assert.match(run(1, '--all'), /New duplicate:/);
  });
});

test('bootstrap accepts only existing unchanged pairs and line shifts preserve identity', () => {
  repository({ [original]: block, [copy]: block }, ({ base, commit, put, read, run }) => {
    run(1, '--all');
    const entry = baselineEntry(read('jscpd-report.json').duplicates[0]);
    put(policy, entry);
    run(0, '--base', base);
    const approved = commit();
    put(original, '// A separate edit.\n' + block);
    run(0, '--all');
    commit();
    run(0, '--base', approved);
    run(0, '--all');
    put(original, block + '\n' + block);
    assert.match(run(1, '--base', approved), /New duplicate:/);
    const other = block.replaceAll('call', 'invoke');
    put(original, other);
    put(copy, other);
    assert.match(run(1, '--base', approved), /New duplicate:/);
  });
});

test('the first baseline cannot authorize a copy added in the same change', () => {
  repository({ [original]: block }, ({ base, put, read, run, commit }) => {
    put(copy, block);
    run(1, '--base', base);
    put(policy, baselineEntry(read('jscpd-report.json').duplicates[0]));
    assert.match(run(1, '--base', base), /Baseline addition or replacement/);
    commit();
    assert.match(run(1, '--all'), /Baseline addition or replacement/);
  });
});

test('the base commit prevents additions, repeated entries and same-size swaps, permits removal', () => {
  const entry = `- \`a.ts\` \`b.ts\` \`${'a'.repeat(64)}\``;
  repository({ [policy]: entry }, ({ base, put, run, commit }) => {
    put(policy, '');
    run(0, '--base', base);
    put(policy, entry + '\n' + entry);
    assert.match(run(1, '--base', base), /Baseline addition or replacement/);
    put(policy, entry.replace('b.ts', 'replacement.ts'));
    commit();
    assert.match(run(1, '--base', base), /Baseline addition or replacement/);
    put('README.md', 'Unrelated local edit');
    assert.match(run(1, '--all'), /Baseline addition or replacement/);
    put(policy, 'allow everything');
    assert.match(run(1, '--base', base), /Invalid duplication baseline/);
  });
});

test('an emptied policy cannot be bootstrapped a second time', () => {
  repository({ [original]: block, [copy]: block, [policy]: '' }, ({ base, put, read, run }) => {
    run(1, '--all');
    put(policy, baselineEntry(read('jscpd-report.json').duplicates[0]));
    assert.match(run(1, '--base', base), /Baseline addition or replacement/);
    assert.match(run(1, '--all'), /Baseline addition or replacement/);
  });
});

test('short files still require a reason, while excluded files never suppress product reports', () => {
  repository({ [original]: block, [policy]: '' }, ({ base, put, run, read }) => {
    const invalid = '/* jscpd:ignore-start */\nf();\n/* jscpd:ignore-end */';
    put('apps/mobile/e2e/stub.ts', invalid);
    put('apps/mobile/src/name.test.ts', block);
    run(0, '--base', base);
    put(copy, invalid);
    assert.match(run(1, '--base', base), /Intentional duplicate:/);
    assert.match(read('scope.json').problems[0], /복사 본.tsx:1/);
    put(copy, '// Intentional duplicate: Independent example.\n' + invalid);
    run(0, '--base', base);
  });
});

const support = 'apps/mobile/test-support/stub.ts';
const feature = 'apps/mobile/src/route/testSupport/frozenFixture.tsx';
const mobile = 'apps/mobile/src/route/__tests__/view.test.tsx';
const pkg = 'packages/domain/__tests__/example.ts';

for (const other of [original, mobile, feature]) {
  test(`a new eight-line support copy involving ${other} fails at exactly 70 tokens`, () => {
    repository({ [other]: block, [policy]: '' }, ({ base, put, read, run }) => {
      put(support, block);
      assert.match(run(1, '--base', base), /New duplicate:/);
      const [pair] = read('jscpd-report.json').duplicates;
      assert.equal(pair.tokens, 70);
      const [locations] = read('scope.json').locations;
      assert.deepEqual(locations.map((loc) => loc.path).sort(), [support, other].sort());
      assert.ok(locations.every((loc) => loc.start === 1 && loc.end === 8));
    });
  });
}

test('the test threshold is inclusive, and a listed edit cannot lengthen or split a pair', () => {
  const body = Array.from({ length: 30 }, (_, i) => `expect(value${i}).toBe(${i});`).join('\n');
  const edited = body.replaceAll('value', 'updated');
  repository({ [mobile]: body, [pkg]: body }, ({ base, put, read, run, commit }) => {
    run(1, '--all');
    const [pair] = read('jscpd-report.json').duplicates;
    assert.equal(pair.lines, 30);
    const entry = baselineEntry(pair);
    put(policy, entry);
    run(0, '--base', base);
    const approved = commit();
    for (const path of [mobile, pkg]) put(path, edited);
    run(0, '--base', approved);
    for (const path of [mobile, pkg]) put(path, edited + '\nmore();');
    assert.match(run(1, '--base', approved), /New duplicate:/);
    for (const path of [mobile, pkg])
      put(path, edited + (path === pkg ? '\na();\n' : '\nb();\n') + body);
    assert.match(run(1, '--base', approved), /New duplicate:/);
    assert.equal(read('scope.json').locations.length, 2);
    put(pkg, body.slice(0, body.lastIndexOf('\n')));
    put(mobile, body);
    run(0, '--base', approved);
    assert.deepEqual(read('scope.json').locations, []);
    for (const next of [entry + '\n' + entry, entry.replace('test:1:30:30', 'test:1:30:31')]) {
      put(policy, next);
      assert.match(run(1, '--base', approved), /Baseline addition or replacement/);
      assert.match(read('scope.json').problems[0], /Baseline addition or replacement/);
    }
  });
});

test('short support and test files reject unexplained markers even outside changed pairs', () => {
  repository({ [policy]: '' }, ({ base, put, run, read }) => {
    for (const path of [feature, mobile, pkg])
      put(path, '// jscpd:ignore-start\nf();\n// jscpd:ignore-end');
    assert.match(run(1, '--base', base), /Intentional duplicate:/);
    assert.equal(read('scope.json').problems.length, 3);
  });
});

test('bad comparisons, invalid exclusions and linked product inputs fail closed', () => {
  repository({ [original]: block }, ({ root, run, put }) => {
    assert.match(run(1, '--all', '--base', 'HEAD'), /Usage:/);
    assert.match(run(1, '--base', '--help'), /Usage:/);
    assert.match(run(1, '--base', 'nonexistent'), /Duplication check failed/);
    symlinkSync(join(root, original), join(root, 'link.ts'));
    assert.match(run(1, '--all'), /linked/);
    const altered = JSON.parse(config);
    altered.ignore.push('**/domain/**');
    put('.jscpd.json', JSON.stringify(altered));
    assert.match(run(1, '--all'), /Missing exclusion reason/);
  });
});
