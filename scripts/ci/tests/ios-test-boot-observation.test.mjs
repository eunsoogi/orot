import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import test from 'node:test';
import { iosTestConfig } from '../ios-test-config.mjs';
import { run } from './ios-test-boot-fixture.mjs';

for (const stream of ['stdout', 'stderr'])
  test(`a zero exit with data migration failure on ${stream} does not publish readiness`, () => {
    const value = run(0, false, 0, false, 0, stream);
    try {
      assert.notEqual(value.outcome.status, 0);
      assert.match(value.outcome[stream], /Data Migration Failed/);
      assert.match(
        value.outcome.stderr,
        /Owned integration test simulator is not booted and available/,
      );
      assert.equal(existsSync(value.environment), false);
      const diagnostics = readFileSync(value.ownerPath + '.preparation.jsonl', 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse);
      assert.deepEqual(
        [diagnostics.at(-1).event, diagnostics.at(-1).stage],
        ['boot-failed', 'boot-readiness'],
      );
      assert.deepEqual(
        diagnostics.slice(-3).map((entry) => entry.event),
        ['boot-migration-marker-observed', 'boot-migration-readiness-rejected', 'boot-failed'],
      );
      assert.ok(value.calls.every((args) => args[1] !== 'spawn' && args[1] !== 'listapps'));
      const resources = readFileSync(value.ownerPath + '.boot.resources.jsonl', 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse);
      assert.equal(resources.at(-1).observations.processes, 'synthetic ps\n');
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  });

test('a zero-exit migration marker publishes readiness after the owned simulator passes every check', () => {
  const value = run(0, false, 0, false, 0, 'stderr', 'ready');
  try {
    assert.equal(value.outcome.status, 0, value.outcome.stderr);
    assert.match(value.outcome.stderr, /Data Migration Failed/);
    assert.equal(
      readFileSync(value.environment, 'utf8'),
      'OROT_IOS_TEST_SIMULATOR_UDID=owned-device\n',
    );
    assert.deepEqual(value.calls.slice(-4), [
      ['simctl', 'list', '-j'],
      ['simctl', 'spawn', 'owned-device', 'launchctl', 'list'],
      ['simctl', 'listapps', 'owned-device'],
      ['plutil', '-lint', '--', '-'],
    ]);
    const diagnostics = readFileSync(value.ownerPath + '.preparation.jsonl', 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse);
    assert.deepEqual(
      diagnostics.slice(-2).map((entry) => entry.event),
      ['boot-migration-marker-observed', 'boot-migration-readiness-confirmed'],
    );
  } finally {
    rmSync(value.root, { recursive: true, force: true });
  }
});

test('a marker never publishes readiness for a foreign simulator or a nonzero bootstatus', () => {
  for (const [status, readiness, failureStage, message] of [
    [0, 'foreign', 'boot-readiness', /iOS simulator ownership mismatch/],
    [65, 'ready', 'bootstatus', /iOS bootstatus failed: 65/],
  ]) {
    const value = run(status, false, 0, false, 0, 'stderr', readiness);
    try {
      assert.notEqual(value.outcome.status, 0);
      assert.match(value.outcome.stderr, message);
      assert.equal(existsSync(value.environment), false);
      assert.ok(value.calls.every((args) => args[1] !== 'spawn' && args[1] !== 'listapps'));
      const diagnostics = readFileSync(value.ownerPath + '.preparation.jsonl', 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse);
      assert.equal(diagnostics.at(-1).stage, failureStage);
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  }
});

for (const status of [0, 65])
  test(`boot readiness status ${status} keeps its required final resource observations`, () => {
    const value = run(status);
    try {
      assert.equal(value.outcome.status === 0, status === 0, value.outcome.stderr);
      assert.match(value.outcome.stdout, /Waiting for Data Migration/);
      if (status === 0) assert.match(value.outcome.stdout, /Finished/);
      const resources = readFileSync(value.ownerPath + '.boot.resources.jsonl', 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse);
      assert.deepEqual(
        resources.map((sample) => sample.stage),
        ['before', 'after'],
      );
      assert.equal(resources[0].observations.processes, 'synthetic ps\n');
      // Skip only after readiness succeeds; failures retain process evidence beside memory and swap.
      assert.deepEqual(
        resources[1].observations,
        status === 0
          ? {
              memory: 'synthetic vm_stat\n',
              swap: 'synthetic sysctl\n',
              processes: {
                unavailable: 'process snapshot skipped after readiness or test success',
              },
            }
          : {
              memory: 'synthetic vm_stat\n',
              swap: 'synthetic sysctl\n',
              processes: 'synthetic ps\n',
            },
      );
      assert.ok(Number.isFinite(resources[1].commandElapsedMs.memory));
      assert.ok(Number.isFinite(resources[1].commandElapsedMs.swap));
      assert.equal(resources[1].commandElapsedMs.processes === null, status === 0);
      assert.equal(value.calls.filter((args) => args[1] === 'boot').length, 1);
      assert.deepEqual(
        value.calls.filter((args) => args[1] === 'bootstatus'),
        [['simctl', 'bootstatus', 'owned-device', '-b']],
      );
      assert.equal(JSON.parse(readFileSync(value.ownerPath, 'utf8')).udid, 'owned-device');
      // The owner remains available to the workflow's unconditional cleanup even if boot fails.
      if (status !== 0) assert.match(value.outcome.stderr, /bootstatus failed: 65/);
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  });

test('a failed simulator boot retains the final process sample and does not publish readiness', () => {
  const value = run(0, false, 0, false, 65);
  try {
    assert.notEqual(value.outcome.status, 0);
    assert.equal(existsSync(value.environment), false);
    assert.equal(value.calls.filter((args) => args[1] === 'bootstatus').length, 0);
    const resources = readFileSync(value.ownerPath + '.boot.resources.jsonl', 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse);
    assert.equal(resources[0].observations.processes, 'synthetic ps\n');
    assert.equal(resources[1].observations.processes, 'synthetic ps\n');
    assert.ok(Number.isFinite(resources[1].commandElapsedMs.processes));
    const diagnostics = readFileSync(value.ownerPath + '.preparation.jsonl', 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse);
    assert.equal(diagnostics.at(-1).event, 'boot-failed');
    assert.equal(diagnostics.at(-1).stage, 'boot');
    assert.equal(diagnostics.at(-1).status, 65);
  } finally {
    rmSync(value.root, { recursive: true, force: true });
  }
});

test('hosted preparation completes only the selected runtime cache before creating or booting a device', () => {
  for (const status of [0, 65]) {
    const value = run(0, true, status);
    try {
      assert.equal(value.outcome.status === 0, status === 0, value.outcome.stderr);
      const cache = value.calls.findIndex((args) => args[1] === 'runtime');
      assert.deepEqual(value.calls[cache], [
        'simctl',
        'runtime',
        'dyld_shared_cache',
        'update',
        iosTestConfig('speech').runtime,
      ]);
      if (status === 0) {
        assert.ok(cache < value.calls.findIndex((args) => args[1] === 'create'));
        assert.ok(cache < value.calls.findIndex((args) => args[1] === 'boot'));
        assert.match(value.outcome.stdout, /Runtime shared cache ready/);
      } else {
        assert.ok(value.calls.every((args) => !['create', 'boot', 'bootstatus'].includes(args[1])));
      }
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  }
});

test('a real bootstatus SIGABRT preserves the original signal and prevents readiness publication', () => {
  for (const blockedDiagnostic of [false, true]) {
    const value = run('SIGABRT', false, 0, blockedDiagnostic);
    try {
      assert.notEqual(value.outcome.status, 0);
      assert.match(value.outcome.stderr, /bootstatus failed: SIGABRT/);
      assert.equal(existsSync(value.environment), false);
      const records = value.outcome.stderr
        .split('\n')
        .filter((line) => line.startsWith('IOS_PREPARATION_DIAGNOSTIC '))
        .map((line) => JSON.parse(line.slice('IOS_PREPARATION_DIAGNOSTIC '.length)));
      const failure = records.find((record) => record.event === 'boot-failed');
      assert.equal(failure?.signal, 'SIGABRT');
      assert.equal(failure?.status, null);
      assert.equal(failure?.stage, 'bootstatus');
      if (!blockedDiagnostic) {
        const saved = readFileSync(value.ownerPath + '.preparation.jsonl', 'utf8')
          .trim()
          .split('\n')
          .map(JSON.parse);
        assert.equal(saved[0].event, 'pre-boot-inventory');
        assert.deepEqual(saved[0].pairs, { status: 'observed-empty', entryCount: 0 });
        assert.equal(saved.at(-1).signal, 'SIGABRT');
        const resources = readFileSync(value.ownerPath + '.boot.resources.jsonl', 'utf8')
          .trim()
          .split('\n')
          .map(JSON.parse);
        assert.equal(resources.at(-1).observations.processes, 'synthetic ps\n');
      } else {
        assert.match(value.outcome.stderr, /diagnostic-write-failed/);
        assert.match(value.outcome.stderr, /resource-write-failed/);
      }
      assert.equal(value.calls.filter((args) => args[1] === 'boot').length, 1);
      assert.equal(value.calls.filter((args) => args[1] === 'bootstatus').length, 1);
      assert.equal(value.calls.filter((args) => args[1] === 'list' && args[2] === '-j').length, 1);
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  }
});

test('local and self-hosted preparation does not update shared runtime caches', () => {
  const value = run(0);
  try {
    assert.equal(value.outcome.status, 0, value.outcome.stderr);
    assert.ok(value.calls.every((args) => args[1] !== 'runtime'));
  } finally {
    rmSync(value.root, { recursive: true, force: true });
  }
});
