import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { focusedReportFolders } from '../ios-focused-results.mjs';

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

test('authentication focus enrolls its owner Simulator and drives Face ID during both protected queries', () => {
  const execution = readFileSync('scripts/ci/run-ios-focused-tests.sh', 'utf8');
  const control = readFileSync('scripts/ci/ios-simulator-biometric-control.mjs', 'utf8');
  const authentication = execution.match(/authentication\)([\s\S]*?)\n\s*;;/)?.[1];

  assert.ok(authentication, 'the complete authentication focus must keep one dispatch branch');
  assert.match(authentication, /ios-simulator-biometric-control\.mjs run/);
  assert.ok(
    control.indexOf("await runAction('enroll')") < control.indexOf('scripts/ci/run-ios-tests.mjs'),
  );
  assert.ok(
    control.indexOf("sendAuthorizationInput: () => runAction('authorize')") >
      control.indexOf('runWithFaceIdAuthorizationInput({'),
    'Face ID authorization input must be sent while the protected Keychain suite is active',
  );
  assert.match(authentication, /ios-test-results\.mjs/);
});

test('focused selection uses its separate workflow and never repeats cases inside full CI', () => {
  const action = readYaml('.github/actions/ios-test-cohort-run/action.yml').runs.steps;
  const full = action.find((step) => step.run?.includes('run-ios-test-cohort.mjs'));
  const cleanup = action.find((step) => step.run?.includes('ios-test-simulator.mjs cleanup'));
  assert.ok(action.indexOf(full) < action.indexOf(cleanup));
  assert.equal(action.filter((step) => step.run?.includes('run-ios-test-cohort.mjs')).length, 1);
  assert.ok(action.every((step) => !step.run?.includes('focused')));
  assert.ok(action.every((step) => !step.with?.name?.startsWith('ios-focused-')));
  assert.equal(cleanup.if, 'always()');
  const focused = readYaml('.github/workflows/ios-focused.yml');
  const manual = focused.jobs.execution.steps;
  assert.equal(
    manual.filter((step) => step.run?.includes('bash scripts/ci/run-ios-focused-tests.sh')).length,
    1,
  );
  assert.ok(
    focused.jobs.completeness.steps.some((step) => step.run?.includes('ios-focused-results.mjs')),
  );
  const completeness = readYaml('.github/workflows/ios-test-completeness.yml').jobs.completeness;
  assert.equal(completeness['runs-on'], 'ubuntu-24.04');
  assert.ok(completeness.steps.every((step) => !step.run?.includes('ios-focused-results.mjs')));
});

test('focused uploads keep every report folder that the aggregation reads', () => {
  const { steps } = readYaml('.github/workflows/ios-focused.yml').jobs.execution;
  const step = steps.find((item) => item.with?.name?.startsWith('ios-focused-execution-'));
  const upload = (uses) =>
    readYaml(uses + '/action.yml').runs.steps.find((item) =>
      item.uses?.startsWith('actions/upload-artifact@'),
    );
  // The aggregation downloads the first artifact. The second is all that remains of a stalled host.
  for (const [saved, directory] of [
    [step.uses.startsWith('./') ? upload(step.uses) : step, 'artifacts/ios-focus'],
    [upload('./.github/actions/ios-unfinished-evidence'), '${{ inputs.directory }}'],
  ]) {
    const paths = saved.with.path.trim().split('\n');
    const missing = Object.values(focusedReportFolders).filter(
      (folder) => !paths.includes(`${directory}/${folder}`),
    );
    assert.deepEqual(missing, [], `${directory} upload must name every focusedReportFolders entry`);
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
