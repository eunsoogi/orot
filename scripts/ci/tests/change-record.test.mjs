import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  comparisonArguments,
  readChangeRecord,
  recordedDiff,
  writeChangeRecord,
} from '../change-record.mjs';
import { resolveChangedPaths, selectChecksForEvent } from '../select-changed-paths.mjs';

const yaml = createRequire(createRequire(import.meta.url).resolve('eslint/package.json'))(
  'js-yaml',
);
const CLI = fileURLToPath(new URL('../change-record.mjs', import.meta.url));
const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(40));
const pull = (base, head, ref = 'main') => ({
  repository: { default_branch: 'main' },
  pull_request: { base: { ref, sha: base }, head: { sha: head } },
});

function withRecord(run) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-change-record-'));
  try {
    return run(join(directory, 'record.json'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('one intact record answers repeated selections of the same event, base and head', () => {
  withRecord((path) => {
    writeChangeRecord(path, [`${a}...${b}`], 'M\0docs/guide.md\0');
    const runDiff = () => assert.fail('the shared comparison was computed again');
    for (let use = 0; use < 2; use += 1)
      assert.deepEqual(
        resolveChangedPaths('pull_request', pull(a, b), (args) =>
          recordedDiff(args, { path, runDiff }),
        ).paths,
        ['docs/guide.md'],
      );
  });
});

test('a new commit, rebase, base change or other event never reuses a stale record', () => {
  withRecord((path) => {
    writeChangeRecord(path, comparisonArguments('pull_request', pull(a, b)), 'M\0docs/old.md\0');
    for (const [event, payload] of [
      ['pull_request', pull(a, c)],
      ['pull_request', pull(c, b)],
      ['push', { before: a, after: b }],
    ]) {
      const args = comparisonArguments(event, payload);
      assert.deepEqual(readChangeRecord(path, args), { output: null, reason: 'stale' });
      assert.equal(recordedDiff(args, { path, runDiff: () => 'fresh' }), 'fresh');
    }
  });
});

test('missing, truncated, edited and foreign records are recomputed', () => {
  withRecord((path) => {
    const args = [`${a}...${b}`];
    assert.equal(readChangeRecord(path, args).reason, 'missing');
    writeChangeRecord(path, args, 'M\0apps/mobile/src/App.tsx\0');
    const intact = readFileSync(path, 'utf8');
    for (const [content, reason] of [
      [intact.slice(0, -20), 'unreadable'],
      [intact.replace('App.tsx', 'Other.tsx'), 'corrupt'],
      [intact.replace('"schemaVersion":1', '"schemaVersion":2'), 'invalid'],
      ['null', 'invalid'],
    ]) {
      writeFileSync(path, content);
      assert.deepEqual(readChangeRecord(path, args), { output: null, reason });
      assert.equal(recordedDiff(args, { path, runDiff: () => 'fresh' }), 'fresh');
    }
  });
});

test('an incomplete diff stays incomplete when shared and selects every check', () => {
  withRecord((path) => {
    writeChangeRecord(path, [`${a}...${b}`], 'M\0apps/mobile/src/App.tsx');
    const runDiff = (args) => recordedDiff(args, { path });
    assert.equal(selectChecksForEvent('pull_request', pull(a, b), runDiff).all, true);
  });
});

test('events without two commits have no shareable comparison', () => {
  assert.equal(comparisonArguments('schedule', {}), null);
  assert.equal(comparisonArguments('workflow_dispatch', {}), null);
  assert.equal(comparisonArguments('push', { before: '0'.repeat(40), after: b }), null);
  assert.equal(comparisonArguments('pull_request', pull('short', b)), null);
});

test('the CLI leaves no record when Git cannot compare the commits', () => {
  withRecord((path) => {
    const event = `${path}.event`;
    writeFileSync(event, JSON.stringify(pull(a, b)));
    const result = spawnSync(process.execPath, [CLI], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: event,
        GITHUB_OUTPUT: `${path}.output`,
        OROT_CHANGE_RECORD: path,
      },
    });
    assert.equal(result.status, 0);
    assert.match(result.stderr, /Change record unavailable/);
    assert.equal(readFileSync(`${path}.output`, 'utf8'), 'computed=false\n');
    assert.equal(readChangeRecord(path, [`${a}...${b}`]).reason, 'missing');
  });
});

test('all four pull request workflows share the record before they select work', () => {
  for (const [file, job, script] of [
    ['code-quality.yml', 'inventory', 'select-changed-paths.mjs'],
    ['policy-check.yml', 'gate_tests', 'check-scope.mjs policy'],
    ['unit-test.yml', 'selection', 'select-changed-paths.mjs'],
    ['ios-compile.yml', 'selection', 'ios-compile-selection.mjs'],
  ]) {
    const caller = yaml.load(readFileSync(`.github/workflows/${file}`, 'utf8')).jobs[job];
    const scope = caller.steps.find((step) => step.uses === './.github/actions/select-unit-scope');
    const steps = scope
      ? yaml.load(readFileSync('.github/actions/select-unit-scope/action.yml', 'utf8')).runs.steps
      : caller.steps;
    if (file === 'unit-test.yml') assert.ok(scope);
    const share = steps.findIndex((step) => step.uses === './.github/actions/change-record');
    assert.equal(steps[share]?.with.compute, 'true', file);
    assert.ok(share < steps.findIndex((step) => step.run?.includes(script)), file);
  }
  const action = readFileSync('.github/actions/change-record/action.yml', 'utf8');
  const keys = [...action.matchAll(/^\s+key: (.+)$/gm)].map((match) => match[1]);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  for (const part of ['event_name', 'base.sha', 'head.sha', 'event.before', 'event.after'])
    assert.ok(keys[0].includes(part), part);
  assert.doesNotMatch(action, /restore-keys/);
});
