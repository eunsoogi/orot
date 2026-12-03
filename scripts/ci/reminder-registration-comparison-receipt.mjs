import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

const selector =
  'OrotIntegrationTests/DailyReminderSystemCenterTests/testDailyCalendarTriggerRegistrationComparedWithOneShot';
const appId = 'com.orot.mobile';
const appPath = 'Release-iphonesimulator/Orot.app';
const outcome = '(pending|accepted-without-pending|UNErrorDomain/-?[0-9]+|other-error)';

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

function exact(items, label) {
  requireEvidence(items.length === 1, `Expected exactly one ${label}`);
  return items[0];
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const readPlist = (path) =>
  JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' }));
const digest = (data) => createHash('sha256').update(data).digest('hex');

function signedBundleDigest(app) {
  // Include signed resources, embedded test code and symlink targets, independent of install path.
  const entries = readdirSync(app, { recursive: true })
    .sort()
    .flatMap((relative) => {
      const path = join(app, relative);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) return [[relative, ['link', readlinkSync(path)]]];
      if (info.isFile()) return [[relative, ['file', digest(readFileSync(path))]]];
      return [];
    });
  return digest(JSON.stringify(entries));
}

function productIdentity(products) {
  const filename = exact(
    readdirSync(products).filter((path) => path.endsWith('.xctestrun')),
    'xctestrun',
  );
  const runfile = join(products, filename);
  const host = readPlist(runfile).OrotIntegrationTests;
  const app = join(products, appPath);
  requireEvidence(host.TestHostPath === `__TESTROOT__/${appPath}`, 'Unexpected test host path');
  requireEvidence(
    host.TestHostBundleIdentifier === appId &&
      readPlist(join(app, 'Info.plist')).CFBundleIdentifier === appId,
    'The selected XCTest and actual app bundle IDs must match',
  );
  return {
    appBundleId: appId,
    appBundleSha256: signedBundleDigest(app),
    xctestrunSha256: digest(readFileSync(runfile)),
  };
}

function comparisonReceipt(identity, artifacts) {
  const owner = readJson(join(artifacts, 'owner.json'));
  const records = readFileSync(join(artifacts, 'owner.json.preparation.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const { runtime, device } = exact(
    records.filter((row) => row.event === 'pre-boot-inventory'),
    'pre-boot inventory record',
  );
  requireEvidence(
    runtime.identifier === owner.runtime &&
      runtime.isAvailable === true &&
      runtime.buildversion &&
      device.udid === owner.udid &&
      device.deviceTypeIdentifier === owner.device,
    'The actual runtime and device must agree with their owner',
  );
  requireEvidence(
    readFileSync(join(artifacts, 'authorization.status'), 'utf8').trim() ===
      'allowed-via-system-prompt',
    'The actual system prompt was not recorded as allowed',
  );
  const attachments = join(artifacts, 'attachments');
  const testCase = exact(
    readJson(join(attachments, 'manifest.json')).filter((record) =>
      record.testIdentifierURL.endsWith('/' + selector),
    ),
    'comparison XCTest record',
  );
  const attachment = exact(
    testCase.attachments.filter((record) =>
      record.suggestedHumanReadableName.startsWith('daily-reminder-trigger-comparison_'),
    ),
    'comparison attachment',
  );
  const filename = attachment.exportedFileName;
  requireEvidence(
    attachment.deviceId === owner.udid &&
      basename(filename) === filename &&
      filename.endsWith('.txt'),
    'Comparison attachment must belong to the owned device',
  );
  // The XCTest only emits the attachment after its authorization and equal future date guards.
  const result = readFileSync(join(attachments, filename), 'utf8')
    .trim()
    .match(new RegExp(`^repeating=${outcome}; one-shot=${outcome}$`, 'u'));
  requireEvidence(result, 'Expected both normalized registration results');
  const cleanup = readJson(join(artifacts, 'owner.json.cleanup.json'));
  requireEvidence(
    cleanup.udid === owner.udid && cleanup.absent === true,
    'Owned Simulator deletion is unverified',
  );
  return {
    selector,
    ...identity,
    authorization: 'authorized',
    triggerPreflight: 'same-future-occurrence',
    runtime: { identifier: runtime.identifier, build: runtime.buildversion },
    device: owner.device,
    repeating: result[1],
    oneShot: result[2],
    ownedSimulatorDeleted: true,
  };
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      baseline: { type: 'string' },
      preflight: { type: 'boolean' },
      'expected-runtime-build': { type: 'string' },
    },
  });
  const [products, artifacts, ...extra] = positionals;
  const { baseline, preflight, 'expected-runtime-build': expectedBuild } = values;
  requireEvidence(
    products && !extra.length && (preflight ? baseline && !artifacts && !expectedBuild : artifacts),
    'Use preflight with a baseline or provide the completed run artifacts',
  );
  const identity = productIdentity(products);
  if (baseline) {
    const previous = readJson(baseline);
    requireEvidence(
      previous.selector === selector &&
        Object.entries(identity).every(([key, value]) => previous[key] === value),
      'Baseline and candidate must use the same signed app and xctestrun',
    );
  }
  const result = preflight ? identity : comparisonReceipt(identity, artifacts);
  if (expectedBuild) {
    requireEvidence(
      result.runtime.build === expectedBuild,
      'Observed Simulator runtime build does not match the comparison plan',
    );
  }
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(`Comparison evidence rejected: ${error.message}`);
  process.exitCode = 1;
}
