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
    // Production Swift now also runs the lifecycle observer audit.
    ['AppDelegate.swift', true],
    ['LaunchScreen.storyboard', false],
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

function trackedSwift() {
  // Search tracked source across the repository, including calls added outside
  // the backup files. Keep the existing host fake visible in the allowlist.
  const paths = execFileSync('git', ['ls-files', '-z', '--', '*.swift'], { encoding: 'utf8' });
  return paths
    .split('\0')
    .filter(Boolean)
    .map((path) => [path, readSwift(path)]);
}

function zoneReferences(sources) {
  // Taking a method reference can bypass the direct call pattern.
  return sources.flatMap(([path, source]) => {
    const references = source.replace(/\bfunc\s+createZone\b/gu, '').matchAll(/\bcreateZone\b/gu);
    return Array.from(references, () => path);
  });
}

const swiftSources = trackedSwift();

test('only account clearance references and directly calls createZone', () => {
  assert.deepEqual(zoneReferences(swiftSources), [store]);
  const clearance = method(readSwift(store), 'clearAccount');
  assert.match(clearance, /\bcreateZone\s*\(/u);
});

test('a createZone method reference assigned for later invocation counts as a zone access', () => {
  const source = `
    func createZone(policy: Policy) async throws {}
    let makeZone = store.createZone
    try await makeZone(policy)
  `;

  assert.deepEqual(zoneReferences([['Restorer.swift', source]]), ['Restorer.swift']);
});

function accountServiceNames(sources) {
  const aliases = /\btypealias\s+(\w+)\s*=\s*(?:\w+\s*\.\s*)*(\w+)\b/gu;
  const declarations = sources.flatMap(([, source]) => [...source.matchAll(aliases)]);
  const names = new Set(['ICloudBackupAccountService']);
  // Follow alias chains across files regardless of declaration order.
  let previousSize;
  do {
    previousSize = names.size;
    for (const [, alias, target] of declarations) {
      if (names.has(target)) names.add(alias);
    }
  } while (names.size !== previousSize);
  return names;
}

function accountConformers(sources) {
  const serviceNames = accountServiceNames(sources);
  const declarations =
    /\b(?:actor|class|enum|extension|protocol|struct)\s+(\w+)(?:\s*<[^>{}]+>)?\s*:\s*([^{}]+)\{/gu;
  return sources.flatMap(([path, source]) =>
    [...source.matchAll(declarations)]
      .filter(([, , inheritance]) => {
        const types = inheritance.split(/\bwhere\b/u)[0].match(/\b\w+\b/gu) ?? [];
        return types.some((name) => serviceNames.has(name));
      })
      .map(([, name]) => `${path}:${name}`),
  );
}

test('only the backup store and its host test fake conform to the account service', () => {
  assert.deepEqual(accountConformers(swiftSources).sort(), [
    `${store}:ICloudBackupStore`,
    'scripts/tests/ICloudBackupZoneTests.swift:Account',
  ]);
});

test('conformance through account service aliases is discovered across Swift files', () => {
  const sources = [
    ['Extra.swift', 'struct Extra: BackupAccount {}'],
    ['BackupAccount.swift', 'typealias BackupAccount = AccountService'],
    ['AccountService.swift', 'typealias AccountService = ICloudBackupAccountService'],
    ['Unrelated.swift', 'struct Unrelated: OtherService {}'],
  ];

  assert.deepEqual(accountConformers(sources), ['Extra.swift:Extra']);
});
