import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const script = resolve('scripts/ci/resolve-oauth-packages.sh');
// The exact SwiftPM warning from a hosted OAuth build that lost github.com for 75 seconds.
const networkWarning =
  "warning: 'swift-log': skipping cache due to an error: Failed to clone repository https://github.com/apple/swift-log.git:";

const transportCause =
  "fatal: unable to access 'https://github.com/apple/swift-log.git/': Failed to connect to github.com port 443 after 75051 ms: Couldn't connect to server";

/** Run the real warning gate around an offline SwiftPM fixture. */
function resolveWith(scenarios) {
  const root = mkdtempSync(join(tmpdir(), 'orot-oauth-resolve-'));
  const bin = join(root, 'bin');
  const scratch = join(root, 'scratch');
  const calls = join(root, 'calls');
  mkdirSync(bin);
  mkdirSync(scratch);
  writeFileSync(join(scratch, 'stale'), '');
  writeFileSync(
    join(bin, 'swift'),
    [
      '#!/usr/bin/env bash',
      `printf '%s\\n' "$*" >> "${calls}"`,
      `count=$(wc -l < "${calls}" | tr -d ' ')`,
      `scenarios=(clean ${scenarios.join(' ')})`,
      'case "${scenarios[$count]:-clean}" in',
      `  network|mixed|cancel) printf '%s\\n' "${networkWarning}" "${transportCause}" >&2 ;;`,
      `  other) printf '%s\\n' "${networkWarning}" "fatal: permission denied" >&2 ;;`,
      'esac',
      'case "${scenarios[$count]:-clean}" in',
      '  missing) echo "error: a Package.resolved file is required" >&2; exit 42 ;;',
      '  invalid|mixed) echo "error: Package.resolved is corrupted or malformed" >&2; exit 42 ;;',
      '  cancel) kill -TERM $$ ;;',
      'esac',
      'echo "Everything is already up-to-date"',
    ].join('\n'),
  );
  chmodSync(join(bin, 'swift'), 0o755);
  const result = spawnSync('bash', [script, scratch, join(root, 'logs')], {
    cwd: resolve('.'),
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
  });
  const invocations = readFileSync(calls, 'utf8').trim().split('\n');
  const staleRemoved = !existsSync(join(scratch, 'stale'));
  rmSync(root, { recursive: true, force: true });
  return { result, invocations, staleRemoved };
}

test('a clean resolve uses only the pinned versions and runs once', () => {
  const { result, invocations, staleRemoved } = resolveWith([]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(invocations.length, 1);
  assert.match(invocations[0], /--package-path packages\/provider-openai /);
  assert.match(invocations[0], /--force-resolved-versions resolve$/);
  assert.equal(staleRemoved, false);
});

test('a network warning fails that attempt and one fresh attempt recovers', () => {
  const { result, invocations, staleRemoved } = resolveWith(['network']);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(invocations.length, 2);
  assert.equal(staleRemoved, true);
  assert.match(result.stderr, /Retrying oauth-package-resolve once in a fresh scratch path/);
});

test('a warning on the retry still fails the step', () => {
  const { result, invocations } = resolveWith(['network', 'network']);

  assert.notEqual(result.status, 0);
  assert.equal(invocations.length, 2);
});

test('a deterministic pin error is not retried, including alongside a transport warning', () => {
  for (const fixture of ['missing', 'invalid', 'mixed']) {
    const { result, invocations, staleRemoved } = resolveWith([fixture]);
    assert.equal(result.status, 42, result.stderr);
    assert.equal(invocations.length, 1);
    assert.equal(staleRemoved, false);
    assert.doesNotMatch(result.stderr, /Retrying/);
  }
});

test('an unrelated cache failure and a cancelled network failure are not retried', () => {
  for (const [fixture, expected] of [
    ['other', 1],
    ['cancel', 143],
  ]) {
    const { result, invocations, staleRemoved } = resolveWith([fixture]);
    assert.equal(result.status, expected, result.stderr);
    assert.equal(invocations.length, 1);
    assert.equal(staleRemoved, false);
    assert.doesNotMatch(result.stderr, /Retrying/);
  }
});

test('the OAuth build resolves the pins before its warning-gated compile', () => {
  const steps = yaml.load(readFileSync('.github/workflows/ios-oauth-build.yml', 'utf8')).jobs.build
    .steps;
  const resolveIndex = steps.findIndex((step) =>
    step.run?.startsWith('scripts/ci/resolve-oauth-packages.sh "$RUNNER_TEMP/orot-oauth-tests" '),
  );
  const buildIndex = steps.findIndex((step) => step.run?.includes(' oauth-test-build '));

  assert.ok(resolveIndex >= 0, 'missing the pinned resolve step');
  assert.ok(resolveIndex < buildIndex, 'the resolve step must run before the gated compile');
  assert.match(steps[buildIndex].run, /fail-on-warning\.mjs -- swift build /);
  assert.match(steps[buildIndex].run, /--force-resolved-versions/);
});
