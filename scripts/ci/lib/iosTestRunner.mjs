import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { iosTestConfig } from '../ios-test-config.mjs';
import { verifyTestRunContract } from '../ios-test-run-contract.mjs';
import { verifyIosTestResults } from '../ios-test-results.mjs';

export function readIosTestOwner(ownerFile) {
  return JSON.parse(readFileSync(ownerFile, 'utf8'));
}

export function readIosTestRun(runFile) {
  return JSON.parse(
    execFileSync('plutil', ['-convert', 'json', '-o', '-', runFile], { encoding: 'utf8' }),
  );
}

export function iosTestApplication(runFile, config) {
  return join(dirname(resolve(runFile)), config.configuration + '-iphonesimulator', config.appName);
}

export function createIosEvidenceDirectory(output) {
  const directory = resolve(output);
  mkdirSync(directory, { recursive: true });
  return directory;
}

export function readIosTestReport(bundle) {
  return JSON.parse(
    execFileSync(
      'xcrun',
      ['xcresulttool', 'get', 'test-results', 'tests', '--path', bundle, '--compact'],
      { encoding: 'utf8' },
    ),
  );
}

export function exportIosTestAttachments(bundle, attachments) {
  execFileSync('xcrun', [
    'xcresulttool',
    'export',
    'attachments',
    '--path',
    bundle,
    '--output-path',
    attachments,
  ]);
}

/** Keep the first execution or result error authoritative, but export any available evidence. */
export function runIosRecordedPhase({
  directory,
  name,
  label,
  profile,
  runFile,
  ownerFile,
  identifiers,
  environment,
  observations,
}) {
  const bundle = join(directory, name + '.xcresult');
  let failure;
  try {
    execFileSync(
      'scripts/ci/run-command.sh',
      [
        label,
        join(directory, name + '.log'),
        '--',
        process.execPath,
        'scripts/ci/run-ios-tests.mjs',
        profile,
        runFile,
        ownerFile,
        bundle,
        ...identifiers,
      ],
      { stdio: 'inherit', env: environment() },
    );
    observations.push(...verifyIosTestResults(readIosTestReport(bundle), identifiers));
  } catch (error) {
    failure = error;
  }
  const attachments = join(directory, name + '-attachments');
  if (existsSync(bundle)) {
    try {
      exportIosTestAttachments(bundle, attachments);
    } catch (error) {
      if (!failure) failure = error;
    }
  }
  if (failure) throw failure;
  return attachments;
}

export function readVerifiedIosTestProduct(profile, runFile, ownerFile) {
  const owner = readIosTestOwner(ownerFile);
  const config = iosTestConfig(profile);
  verifyTestRunContract(readIosTestRun(runFile), config);
  return { owner, application: iosTestApplication(runFile, config) };
}

/** Record the original failed phase even when the owned cleanup also fails. */
export async function runIosPersistence({
  directory,
  started,
  observations,
  execute,
  reset,
  cleanupFailureLabel,
  details = {},
  notRun,
}) {
  let receipts;
  let failure;
  try {
    receipts = await execute();
  } catch (error) {
    failure = error;
  }
  let cleanup;
  try {
    cleanup = await reset();
  } catch (error) {
    if (!failure) failure = error;
    else console.error(cleanupFailureLabel + String(error));
  }
  writeFileSync(
    join(directory, 'results.json'),
    JSON.stringify(
      {
        profile: 'core',
        ...details,
        observations,
        receipts,
        cleanup,
        passed: !failure,
        failure: failure ? String(failure) : null,
        ...(notRun ? { notRun: notRun() } : {}),
        elapsedMs: Date.now() - started,
      },
      null,
      2,
    ) + '\n',
  );
  if (failure) throw failure;
}

export function writeIosPhaseReceipt(directory, name, receipt) {
  writeFileSync(join(directory, name + '-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
}
