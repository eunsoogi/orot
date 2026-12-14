import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { iosTestConfig } from '../ios-test-config.mjs';
import { statePersistenceTests } from '../state-persistence-test-phases.mjs';
import { createProductFixture } from './ios-test-products-fixture.mjs';

const repo = process.cwd();
const script = 'run-ios-state-persistence-tests.mjs';
const owner = '11111111-2222-4333-8444-555555555555';

function runFixture(mode, entry = resolve(repo, 'scripts/ci', script)) {
  const fixture = createProductFixture();
  try {
    const bin = join(fixture.root, 'bin');
    const ci = join(fixture.source, 'scripts/ci');
    const output = join(fixture.root, 'evidence');
    const trace = join(fixture.root, 'calls.jsonl');
    const ownerFile = join(fixture.root, 'owner.json');
    const config = iosTestConfig('core');
    const runFile = join(
      fixture.products,
      'OrotTests_iphonesimulator' + config.sdk + '-' + config.architecture + '.xctestrun',
    );
    mkdirSync(ci, { recursive: true });
    writeFileSync(ownerFile, JSON.stringify({ udid: owner }));
    const stubs = ['ios-test-fixture-container.mjs', 'ios-test-scoped-reset.mjs'];
    for (const name of readdirSync(resolve(repo, 'scripts/ci'))) {
      if (name !== script && name !== 'run-command.sh' && !stubs.includes(name))
        symlinkSync(resolve(repo, 'scripts/ci', name), join(ci, name));
    }
    copyFileSync(entry, join(ci, script));
    const traceCode =
      "import { appendFileSync } from 'node:fs';\n" +
      "const record = value => appendFileSync(process.env.FIXTURE_TRACE, JSON.stringify(value) + '\\n');\n";
    writeFileSync(
      join(ci, stubs[0]),
      traceCode +
        "export function resetIosTestFixtureContainer(...args) { record(['reset', ...args]); }\n",
    );
    writeFileSync(
      join(ci, stubs[1]),
      traceCode +
        "export function runIosFixtureCommand(...args) { record(['cleanup', ...args]); if (process.env.FIXTURE_MODE === 'process') throw new Error('fixture cleanup rejected'); return { reset: true }; }\n",
    );
    const fakeCommand = join(ci, 'run-command.sh');
    return runCommands({ fixture, trace, ownerFile, runFile, output, bin, ci, fakeCommand, mode });
  } finally {
    fixture.dispose();
  }
}

function runCommands({ fixture, trace, ownerFile, runFile, output, bin, ci, fakeCommand, mode }) {
  const tool =
    '#!' +
    process.execPath +
    '\n' +
    [
      "const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');",
      "const { basename, join } = require('node:path');",
      'const args = process.argv.slice(2);',
      'const mode = process.env.FIXTURE_MODE;',
      'const call = basename(process.argv[1]);',
      "appendFileSync(process.env.FIXTURE_TRACE, JSON.stringify([call, ...args]) + '\\n');",
      "if (call === 'run-command.sh') {",
      ' const [label, , separator, , runner, profile, , , bundle, identifier, ...extra] = args;',
      " if (!/^state-persistence-0[123]$/.test(label) || separator !== '--' || runner !== 'scripts/ci/run-ios-tests.mjs' || profile !== 'core' || extra.length) process.exit(99);",
      ' mkdirSync(bundle);',
      ' const phase = process.env.OROT_IOS_STATE_PHASE;',
      ' const processIdentifier = { seed: 10, resume: 11, absence: 12 }[phase];',
      ' const receipt = { phase, processIdentifier, fixtureIdentifier: process.env.TEST_RUNNER_OROT_STATE_FIXTURE, memoryIdentifier: process.env.TEST_RUNNER_OROT_STATE_MEMORY_FIXTURE };',
      ' if (JSON.stringify(JSON.parse(process.env.TEST_RUNNER_OROT_STATE_PREVIOUS_PIDS)) !== JSON.stringify({ seed: [], resume: [10], absence: [10, 11] }[phase])) process.exit(98);',
      " writeFileSync(join(bundle, 'fixture.json'), JSON.stringify({ identifier, receipt }));",
      " if (mode === 'process') process.exit(65);",
      '} else {',
      " const bundle = args[args.indexOf('--path') + 1];",
      " const { identifier, receipt } = JSON.parse(readFileSync(join(bundle, 'fixture.json')));",
      " if (args[1] === 'get') console.log(JSON.stringify({ testNodes: [{ nodeType: 'Test Case', nodeIdentifier: identifier, result: mode === 'result' ? 'Failed' : 'Passed' }] }));",
      " else if (args[1] === 'export') {",
      "  if (mode !== 'pass') process.exit(23);",
      "  const dest = args[args.indexOf('--output-path') + 1]; const file = '11111111-2222-4333-8444-555555555555.json';",
      '  mkdirSync(dest);',
      '  writeFileSync(join(dest, file), JSON.stringify(receipt));',
      "  writeFileSync(join(dest, 'manifest.json'), JSON.stringify([{ testIdentifier: identifier.split('/').slice(1).join('/') + '()', attachments: [{ exportedFileName: file, deviceId: '" +
        owner +
        "', suggestedHumanReadableName: 'state-persistence-' + receipt.phase + '_synthetic' }] }]));",
      ' } else process.exit(97);',
      '}',
    ].join('\n');
  writeFileSync(fakeCommand, tool, { mode: 0o755 });
  writeFileSync(join(bin, 'xcrun'), tool, { mode: 0o755 });
  const invocation = spawnSync(process.execPath, [join(ci, script), runFile, ownerFile, output], {
    cwd: fixture.source,
    env: { ...fixture.env, FIXTURE_MODE: mode, FIXTURE_TRACE: trace },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.ifError(invocation.error);
  const record = JSON.parse(readFileSync(join(output, 'results.json'), 'utf8'));
  assert.ok(record.elapsedMs >= 0);
  delete record.elapsedMs;
  if (record.failure) record.failure = record.failure.replaceAll(fixture.root, '<fixture>');
  const calls = readFileSync(trace, 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
    .map((call) =>
      call.map((value) =>
        typeof value === 'string' ? value.replaceAll(fixture.root, '<fixture>') : value,
      ),
    );
  return { status: invocation.status, stderr: invocation.stderr, record, calls };
}

test('the exact persistence CLI keeps first status, phase command and evidence order', () => {
  const passed = runFixture('pass');
  assert.equal(passed.status, 0);
  assert.equal(passed.record.passed, true);
  assert.deepEqual(
    passed.record.observations.map(({ identifier }) => identifier),
    statePersistenceTests,
  );
  assert.deepEqual(
    passed.record.receipts.map(({ processIdentifier }) => processIdentifier),
    [10, 11, 12],
  );
  assert.deepEqual(passed.record.cleanup, { reset: true });

  for (const [mode, error, sequence] of [
    [
      'process',
      /^Error: Command failed: scripts\/ci\/run-command\.sh state-persistence-01 /,
      ['reset', 'run-command.sh', 'export', 'cleanup'],
    ],
    [
      'result',
      /^Error: iOS test did not pass on its first execution:/,
      ['reset', 'run-command.sh', 'get', 'export', 'cleanup'],
    ],
    [
      'export',
      /^Error: Command failed: xcrun xcresulttool export attachments /,
      ['reset', 'run-command.sh', 'get', 'export', 'cleanup'],
    ],
  ]) {
    const failed = runFixture(mode);
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.record.failure, error);
    assert.deepEqual(
      failed.calls.map(([tool, , action]) => (tool === 'xcrun' ? action : tool)),
      sequence,
    );
    assert.equal(failed.record.passed, false);
    assert.equal('receipts' in failed.record, false);
    assert.deepEqual(
      failed.record.observations.map(({ identifier }) => identifier),
      mode === 'export' ? statePersistenceTests.slice(0, 1) : [],
    );
    if (mode === 'process') {
      assert.match(failed.stderr, /status: 65/);
      assert.match(
        failed.stderr,
        /State persistence cleanup also failed: Error: fixture cleanup rejected/,
      );
      assert.equal('cleanup' in failed.record, false);
    } else {
      assert.deepEqual(failed.record.cleanup, { reset: true });
    }
  }
});
