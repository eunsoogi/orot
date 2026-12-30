import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const readYaml = (path) => yaml.load(readFileSync(path, 'utf8'));

// Synthetic child executables observe the shared dispatcher and exit propagation; no Apple command runs here.
function fixture(mode, identifier = 'Target/Suite/testSelected', status = 0) {
  const root = mkdtempSync(join(tmpdir(), 'orot-focused-execution-'));
  const bin = join(root, 'bin');
  const calls = join(root, 'calls.jsonl');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'node'),
    `#!${process.execPath}
const fs=require('node:fs'); const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({args,suite:process.env.OROT_IOS_TEST_SUITE})+'\\n');
process.exit(${status});
`,
    { mode: 0o755 },
  );
  const products = join(root, 'verified products.xctestrun');
  const owner = join(root, 'owned destination.json');
  const output = join(root, 'selected evidence');
  const outcome = spawnSync(
    '/bin/bash',
    ['scripts/ci/run-ios-focused-tests.sh', 'fixtures', mode, identifier, products, owner, output],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: bin + ':' + process.env.PATH,
        OROT_IOS_TEST_SUITE: 'navigation',
      },
    },
  );
  return {
    products,
    owner,
    output,
    outcome,
    calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : [],
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('shared focus dispatch preserves exact case, empty fixture group and stateful phase arguments', () => {
  for (const [mode, identifier] of [
    ['plain', 'Target/Suite/testSelected'],
    ['fixture', 'Target/Suite/testSelected'],
    ['fixture', ''],
    ['backup', ''],
    ['local-model', ''],
    ['speech-journey', ''],
    ['fixture-isolation', ''],
    ['recording-persistence', ''],
    ['state-persistence', ''],
    ['encounter-review-persistence', ''],
  ]) {
    const value = fixture(mode, identifier);
    try {
      assert.equal(value.outcome.status, 0, value.outcome.stderr);
      const child = value.calls[0];
      assert.equal(child.suite, 'navigation');
      const suffix = mode === 'plain' ? 'results.xcresult' : mode === 'fixture' ? 'fixtures' : mode;
      const driver =
        mode === 'plain'
          ? 'run-ios-tests.mjs'
          : mode === 'fixture'
            ? 'run-ios-fixture-tests.mjs'
            : `run-ios-${mode}-tests.mjs`;
      const args = [
        'scripts/ci/' + driver,
        ...(['plain', 'fixture'].includes(mode) ? ['fixtures'] : []),
        value.products,
        value.owner,
        join(value.output, suffix),
        ...(identifier ? [identifier] : []),
      ];
      assert.deepEqual(child.args, args);
      assert.equal(value.calls.length, mode === 'plain' ? 2 : 1);
      if (mode === 'plain')
        assert.deepEqual(value.calls[1].args, [
          'scripts/ci/ios-test-results.mjs',
          'fixtures',
          join(value.output, suffix),
          join(value.output, 'results.json'),
          identifier,
        ]);
    } finally {
      value.dispose();
    }
  }
});

test('the first focused failure prevents verification and any retry or fallback', () => {
  for (const mode of [
    'plain',
    'fixture',
    'backup',
    'local-model',
    'speech-journey',
    'fixture-isolation',
    'recording-persistence',
    'state-persistence',
  ]) {
    const value = fixture(mode, mode === 'plain' ? 'Target/Suite/testSelected' : '', 65);
    try {
      assert.equal(value.outcome.status, 65);
      assert.equal(value.calls.length, 1);
    } finally {
      value.dispose();
    }
  }
  for (const [mode, identifier] of [
    ['unknown', ''],
    ['plain', ''],
  ]) {
    const value = fixture(mode, identifier);
    try {
      assert.notEqual(value.outcome.status, 0);
      assert.deepEqual(value.calls, []);
    } finally {
      value.dispose();
    }
  }
});

test('candidate result validation preserves a verifier failure before artifact publication', () => {
  const steps = readYaml('.github/workflows/ios-focused.yml').jobs.completeness.steps;
  const verify = steps.find((step) => step.run?.includes('ios-focused-results.mjs'));
  const publish = steps.find((step) => step.name === 'Preserve the verified focused result');
  assert.ok(steps.indexOf(verify) < steps.indexOf(publish));
  assert.equal(publish.if, 'inputs.candidate');
  const root = mkdtempSync(join(tmpdir(), 'orot-focused-failure-'));
  try {
    const result = spawnSync(
      'bash',
      [
        '-e',
        '-c',
        verify.run.replaceAll('artifacts/ios-focused-result.json', join(root, 'result.json')),
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, PROFILE: 'bad', SOURCE_FILE: 'missing', TEST_ID: 'missing' },
      },
    );
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
