import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeChangeRecord } from '../../ci/change-record.mjs';
import { selectAffectedEntries } from '../affected.mjs';
import { getRepositoryRoot } from '../inventory.mjs';

const root = getRepositoryRoot();
const [base, head] = ['a'.repeat(40), 'b'.repeat(40)];
const payload = {
  repository: { default_branch: 'main' },
  pull_request: { base: { ref: 'main', sha: base }, head: { sha: head } },
};
const surface = (path, name = 'typescript') => ({ path, kind: 'surface', surface: name });
const entries = [
  surface('apps/mobile/src/a.ts'),
  surface('apps/mobile/src/b.ts'),
  { path: 'docs/a.md', kind: 'non-code' },
];
const select = (runDiff, eventName = 'pull_request') =>
  selectAffectedEntries(entries, { eventName, payload, runDiff });

test('only changed files reach per-file tools and deleted files leave the selection', () => {
  const changed = select(
    () => 'M\0apps/mobile/src/b.ts\0D\0apps/mobile/src/gone.ts\0M\0docs/a.md\0',
  );
  assert.equal(changed.complete, false);
  assert.deepEqual(changed.entries, [entries[1]]);
  const renamed = select(() => 'R100\0apps/mobile/src/old.ts\0apps/mobile/src/a.ts\0');
  assert.deepEqual(renamed.entries, [entries[0]]);
});

test('an unknown scope checks every file instead of none', () => {
  const missing = () => {
    throw new Error('Change record is missing');
  };
  for (const runDiff of [missing, () => 'M\0apps/mobile/src/a.ts', () => 'M\0.prettierrc.json\0'])
    assert.deepEqual(select(runDiff), { entries, complete: true });
  assert.equal(select(() => 'M\0apps/mobile/src/a.ts\0', 'push').complete, true);
});

test('checks that read other files refuse a narrowed scope', () => {
  for (const [args, message] of [
    [['lint', '--surface', 'shell', '--affected'], /cannot be narrowed: shell/],
    [['lint', '--surface', 'yaml', '--affected'], /cannot be narrowed: yaml/],
    [['lint', '--affected'], /cannot be narrowed: all/],
    [['format:write', '--affected'], /available only for a lint or format check/],
    [['inventory', '--affected'], /available only for a lint or format check/],
  ]) {
    const result = spawnSync(process.execPath, ['scripts/quality/quality.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, message);
  }
});

test('a damaged shared record is reported and widens the check', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-affected-'));
  const previous = process.env.OROT_CHANGE_RECORD;
  try {
    process.env.OROT_CHANGE_RECORD = join(directory, 'record.json');
    const scope = () => selectAffectedEntries(entries, { eventName: 'pull_request', payload });
    assert.equal(scope().complete, true);
    writeChangeRecord(
      process.env.OROT_CHANGE_RECORD,
      [`${base}...${head}`],
      'M\0apps/mobile/src/a.ts\0',
    );
    assert.deepEqual(scope().entries, [entries[0]]);
    writeFileSync(process.env.OROT_CHANGE_RECORD, '{');
    assert.equal(scope().complete, true);
  } finally {
    if (previous === undefined) delete process.env.OROT_CHANGE_RECORD;
    else process.env.OROT_CHANGE_RECORD = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});
