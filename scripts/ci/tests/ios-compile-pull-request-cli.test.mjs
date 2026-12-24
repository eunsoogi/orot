import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { awaitCommand, reusePullRequestCompile } from '../ios-compile-pull-request-cli.mjs';
import { pullRequestContext } from '../ios-compile-pull-request.mjs';
import { git } from '../repository-files.mjs';
import {
  OTHER_KEY,
  PR,
  createPullRequest,
  mac,
  pullRun,
  reader,
} from './ios-compile-pull-request-fixtures.mjs';

const SCREEN = 'apps/mobile/src/ui/Screen.tsx';
const SWIFT = 'apps/mobile/ios/OrotMobile/Preview.swift';
const WORKFLOW = '.github/workflows/ios-compile.yml';
const keyOf = ({ env, payload, cwd }) => pullRequestContext(env, payload, { cwd }).key;
const native = () => ({ compile: true, reason: 'native-inputs-changed', paths: [SWIFT] });

/** Select for one event against earlier runs and return the outputs with the final selection. */
async function select(event, entries, { env = {}, selection = native(), read } = {}) {
  const { read: prepared, asked } = reader(entries);
  const outputs = await reusePullRequestCompile(
    { ...event.env, ...env },
    event.payload,
    selection,
    {
      cwd: event.cwd,
      read: read ?? prepared,
    },
  );
  return { outputs, selection, asked };
}

test('the fingerprint describes the merge result, not the head commit', (t) => {
  const pull = createPullRequest(t);
  pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const first = keyOf(pull.merge());
  assert.match(first, /^[a-f0-9]{64}$/);
  pull.push({ [SCREEN]: 'export const screen = 2;\n', 'docs/notes.md': 'next\n' });
  assert.equal(keyOf(pull.merge()), first);
  pull.advance({ 'docs/other.md': 'base documentation\n' });
  assert.equal(keyOf(pull.merge()), first);
  // The head stays the same; only the base branch brings a native change.
  pull.advance({ 'apps/mobile/ios/OrotMobile/Base.swift': 'let base = 1\n' });
  assert.notEqual(keyOf(pull.merge()), first);
});

test('a changed, deleted or renamed input, toolchain or workflow has another fingerprint', (t) => {
  const pull = createPullRequest(t);
  pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const seen = new Set([keyOf(pull.merge())]);
  const expectNew = (name) => {
    const key = keyOf(pull.merge());
    assert.ok(key && !seen.has(key), name);
    seen.add(key);
  };
  pull.push({ [WORKFLOW]: 'name: iOS Compile\nenv: { DEVELOPER_DIR: other }\n' });
  expectNew('workflow and toolchain');
  pull.push({ '.github/actions/ios-native-toolchain/action.yml': 'name: toolchain\n' });
  expectNew('toolchain action');
  pull.push({ 'pnpm-lock.yaml': 'lockfileVersion: 9.1\n' });
  expectNew('dependencies');
  rmSync(join(pull.root, SWIFT));
  pull.push({ 'apps/mobile/ios/OrotMobile/Renamed.swift': 'func render() -> Int { 2 }\n' });
  expectNew('renamed source');
  rmSync(join(pull.root, 'apps/mobile/ios/OrotMobile/Renamed.swift'));
  pull.push({ 'docs/notes.md': 'deleted a source\n' });
  expectNew('deleted source');
});

test('a shallow checkout of the merge commit has the same fingerprint', (t) => {
  const pull = createPullRequest(t);
  pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const event = pull.merge();
  const shallow = join(pull.root, 'shallow');
  git(pull.root, 'branch', 'merged', event.env.GITHUB_SHA);
  git(pull.root, 'clone', '-q', '--depth=1', '--branch=merged', `file://${pull.root}`, shallow);
  assert.equal(git(shallow, 'rev-list', '--count', 'HEAD').trim(), '1');
  assert.equal(keyOf({ ...event, cwd: shallow }), keyOf(event));
});

test('forks, other events and an unexpected checkout have no usable identity', (t) => {
  const pull = createPullRequest(t);
  const head = pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const { env, payload, cwd } = pull.merge();
  const withHead = (changes) => ({
    pull_request: { ...payload.pull_request, head: { ...payload.pull_request.head, ...changes } },
  });
  const reason = (envChanges, event = payload) =>
    pullRequestContext({ ...env, ...envChanges }, event, { cwd }).reason;
  assert.equal(reason({}), undefined);
  assert.equal(reason({ GITHUB_EVENT_NAME: 'push' }), 'non-pull-request-event');
  assert.equal(reason({ GITHUB_REPOSITORY: 'someone/orot' }), 'wrong-repository');
  const fork = { full_name: 'someone/orot', fork: true };
  assert.equal(reason({}, withHead({ repo: fork })), 'fork-pull-request');
  assert.equal(reason({}, withHead({ repo: null })), 'fork-pull-request');
  assert.equal(reason({ GITHUB_SHA: head }), 'git-history-mismatch');
  assert.equal(reason({}, withHead({ sha: 'b'.repeat(40) })), 'git-history-mismatch');
  assert.equal(reason({}, null), 'fork-pull-request');
  git(cwd, 'checkout', '-q', head);
  assert.equal(reason({ GITHUB_SHA: head }), 'git-history-mismatch');
});

test('selection accepts, waits or compiles and always records the fingerprint', async (t) => {
  const pull = createPullRequest(t);
  pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const event = pull.merge();
  const key = keyOf(event);
  const same = { requested: { key }, compiled: { key } };
  const { run } = pullRun();

  const hit = await select(event, [pullRun(same)]);
  assert.equal(hit.selection.compile, false);
  assert.deepEqual(hit.outputs, {
    fingerprint: key,
    accepted: `commit=${run.head_sha} run=500 attempt=1`,
    supersede: false,
  });

  const wait = await select(event, [pullRun({ ...same, build: mac.waiting })]);
  assert.equal(wait.selection.compile, true);
  assert.deepEqual(wait.outputs, {
    fingerprint: key,
    awaited_run: 500,
    awaited_attempt: 1,
    awaited_commit: run.head_sha,
  });

  const other = { requested: { key: OTHER_KEY }, compiled: { key: OTHER_KEY } };
  const compiles = { selection: native(), outputs: { fingerprint: key } };
  const unavailable = async () => {
    throw new Error('GitHub API 503');
  };
  for (const [name, entries, options, requests] of [
    ['changed inputs', [pullRun(other)], {}, 2],
    ['failed compile', [pullRun({ ...same, build: mac.failure })], {}, 2],
    ['reuse switched off', [pullRun(same)], { env: { IOS_COMPILE_REUSE: 'false' } }, 0],
    ['unknown switch value', [pullRun(same)], { env: { IOS_COMPILE_REUSE: 'maybe' } }, 0],
    ['rerun', [pullRun(same)], { env: { GITHUB_RUN_ATTEMPT: '2' } }, 0],
    ['no token', [pullRun(same)], { env: { GITHUB_TOKEN: '' } }, 0],
    ['no run ID', [pullRun(same)], { env: { GITHUB_RUN_ID: '' } }, 0],
    ['unavailable API', [], { read: unavailable }, 0],
  ]) {
    const { asked, ...result } = await select(event, entries, options);
    assert.deepEqual(result, compiles, name);
    assert.equal(asked.length, requests, name);
  }
});

test('an uncertain selection compiles even when identical evidence exists', async (t) => {
  const pull = createPullRequest(t);
  pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const event = pull.merge();
  const key = keyOf(event);
  const selection = { compile: true, reason: 'comparison-unavailable', paths: [] };
  const result = await select(event, [pullRun({ requested: { key }, compiled: { key } })], {
    selection,
  });
  assert.equal(result.selection.compile, true);
  assert.equal(result.outputs.accepted, undefined);
});

test('a push without a compile stops an outdated one only while a run is unfinished', async (t) => {
  const pull = createPullRequest(t);
  pull.push({ 'docs/notes.md': 'next\n' });
  const event = pull.merge();
  const none = () => ({ compile: false, reason: 'no-native-inputs', paths: [] });
  const supersede = async (entries, options = {}) => {
    const result = await select(event, entries, { selection: none(), ...options });
    assert.equal(result.selection.compile, false);
    assert.ok(result.asked.length <= 1);
    return result.outputs.supersede;
  };
  assert.equal(await supersede([]), false);
  assert.equal(await supersede([pullRun()]), false);
  assert.equal(await supersede([pullRun({ build: mac.running })]), true);
  assert.equal(await supersede([], { env: { GITHUB_TOKEN: '' } }), true);
});

test('the wait command passes only on success and rejects unusable input', async (t) => {
  const pull = createPullRequest(t);
  pull.push({ [SWIFT]: 'func render() -> Int { 2 }\n' });
  const { env, payload, cwd } = pull.merge();
  const key = keyOf({ env, payload, cwd });
  const done = pullRun({ requested: { key }, compiled: { key } });
  const failed = pullRun({ requested: { key }, build: mac.failure });
  const awaited = { AWAITED_RUN: '500', AWAITED_ATTEMPT: '1', AWAITED_COMMIT: done.run.head_sha };
  const wait = async (entry, changes = {}) => {
    const { read, asked } = reader([entry]);
    const run = { ...env, ...awaited, ...changes };
    return { ...(await awaitCommand(run, payload, { cwd, read })), requests: asked.length };
  };
  assert.deepEqual(await wait(done), {
    compile: false,
    accepted: `commit=${done.run.head_sha} run=500 attempt=1`,
    requests: 3,
  });
  assert.deepEqual(await wait(failed), { compile: true, requests: 2 });
  for (const changes of [
    { AWAITED_RUN: '' },
    { AWAITED_ATTEMPT: 'x' },
    { AWAITED_COMMIT: 'main' },
    { IOS_COMPILE_REUSE: 'off' },
    { GITHUB_SHA: 'b'.repeat(40) },
  ])
    assert.deepEqual(await wait(done, changes), { compile: true, requests: 0 });
  assert.equal(PR, payload.pull_request.number);
});
