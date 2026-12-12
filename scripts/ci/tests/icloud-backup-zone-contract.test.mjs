import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectChecksForEvent } from '../select-changed-paths.mjs';

const app = 'apps/mobile/ios/OrotMobile/';
const store = `${app}ICloudBackupStore.swift`;

test('Swift-only backup zone contract changes run policy tests', () => {
  const event = {
    pull_request: { base: { sha: 'a'.repeat(40) }, head: { sha: 'b'.repeat(40) } },
  };
  for (const [file, policyTests] of [
    ['ICloudBackupRestorer.swift', true],
    ['ICloudBackupRunner.swift', true],
    ['ICloudBackupStore.swift', true],
    ['AppDelegate.swift', false],
  ]) {
    const path = app + file;
    const selection = selectChecksForEvent('pull_request', event, () => `M\0${path}\0`);

    assert.equal(selection.reason, 'matched-paths', path);
    assert.equal(selection.policy_tests, policyTests, path);
    assert.equal(selection.ios_build, true, path);
    assert.equal(selection.ios_tests, true, path);
  }
});

function readSwift(path) {
  // Mask comments and strings so prose cannot count as a call or conformance.
  return readFileSync(path, 'utf8').replace(
    /"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu,
    (text) => text.replace(/[^\n]/gu, ' '),
  );
}

function method(source, name) {
  const declaration = new RegExp(`^ {4}[^\\S\\n]*(?:\\w+ )*func ${name}\\s*\\(`, 'mu');
  const start = source.search(declaration);
  assert.notEqual(start, -1, `Missing Swift method ${name}`);
  const rest = source.slice(start);
  const end = rest.search(/^ {4}\}/mu);
  assert.notEqual(end, -1, `Missing end of Swift method ${name}`);
  return rest.slice(0, end);
}

for (const [file, name, mode] of [
  ['ICloudBackupRestorer.swift', 'offers', 'read'],
  ['ICloudBackupRestorer.swift', 'prepare', 'read'],
  ['ICloudBackupRunner.swift', 'accountState', 'read'],
  ['ICloudBackupRunner.swift', 'prepare', 'write'],
  ['ICloudBackupRunner.swift', 'run', 'write'],
]) {
  test(`${file} ${name} checks the iCloud account in ${mode} mode`, () => {
    const body = method(readSwift(app + file), name);
    const calls = [...body.matchAll(/\bclearAccount\s*\(([^)]*)\)/gu)];
    assert.equal(calls.length, 1, 'Expected a single account clearance call');
    const zone = calls[0][1].match(/\bzone\s*:\s*\.\s*(\w+)\s*,?\s*$/u);
    assert.equal(zone?.[1], mode, 'Unexpected zone mode for account clearance');
  });
}

function trackedSwiftWith(token) {
  // Search tracked source across the repository, including calls added outside
  // the backup files. Keep the existing host fake visible in the allowlist.
  const paths = execFileSync('git', ['ls-files', '-z', '--', '*.swift'], { encoding: 'utf8' });
  return paths
    .split('\0')
    .filter(Boolean)
    .map((path) => [path, readSwift(path)])
    .filter(([, source]) => source.includes(token));
}

test('only account clearance calls createZone', () => {
  const countCalls = (source) =>
    [...source.replace(/\bfunc\s+createZone\b/gu, '').matchAll(/\bcreateZone\s*\(/gu)].length;
  const callers = trackedSwiftWith('createZone').flatMap(([path, source]) =>
    Array.from({ length: countCalls(source) }, () => path),
  );
  assert.deepEqual(callers, [store]);
  assert.equal(countCalls(method(readSwift(store), 'clearAccount')), 1);
});

test('only the backup store and its host test fake conform to the account service', () => {
  const declarations =
    /\b(?:actor|class|enum|extension|protocol|struct)\s+(\w+)(?:\s*<[^>{}]+>)?\s*:\s*([^{}]+)\{/gu;
  const conformers = trackedSwiftWith('ICloudBackupAccountService').flatMap(([path, source]) =>
    [...source.matchAll(declarations)]
      .filter(([, , inheritance]) =>
        /\bICloudBackupAccountService\b/u.test(inheritance.split(/\bwhere\b/u)[0]),
      )
      .map(([, name]) => `${path}:${name}`),
  );
  assert.deepEqual(conformers.sort(), [
    `${store}:ICloudBackupStore`,
    'scripts/tests/ICloudBackupZoneTests.swift:Account',
  ]);
});
