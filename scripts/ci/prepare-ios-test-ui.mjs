import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { hostConnectionTest } from './ios-test-preparation-contract.mjs';
import { readCommand } from './ios-progress.mjs';
import { tryIosSimulatorCommand } from './ios-simulator-commands.mjs';
import { verifyIosTestResults } from './ios-test-results.mjs';

/**
 * The host test has already passed when these two diagnostics run, so neither may use up the time of the stage.
 * Without a limit, the screenshot waited for 307 to 407 seconds in three hosted jobs until the stage was stopped.
 * Screenshots that ended by themselves took 14 to 31 seconds. docs/ci-performance.md has the runs.
 */
const screenshotLimitMs = 60_000;
const guiLaunchLimitMs = 30_000;

const [profile, runFile, ownerFile, directory] = process.argv.slice(2);
if (!directory || !runFile || process.env.GITHUB_ACTIONS !== 'true')
  throw new Error('Simulator UI preparation requires its hosted Actions execution');
const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
if (!/^[a-f0-9-]{36}$/i.test(owner.udid))
  throw new Error('Simulator UI preparation requires its owned destination');
const evidence = resolve(directory);
mkdirSync(evidence, { recursive: true });
const metadata = resolve(evidence, 'ui-bootstrap.json');
if (existsSync(metadata)) throw new Error('Existing Simulator UI preparation evidence');
const started = Date.now();
const monotonicStarted = performance.now();
const developer = process.env.DEVELOPER_DIR;
if (!developer || !isAbsolute(developer))
  throw new Error('Simulator UI preparation requires the explicit selected Xcode directory');
// Core's integration-first executions reached XCUI while cold standalone UI runners failed before their cases.
// Exercise the same real app-host/JS boundary as a separate preparation result, without another boot or retry.
const serviceResult = resolve(evidence, 'host-preparation.xcresult');
// run-ios-tests.mjs performs a fresh ownership check before invoking Xcode.
// This wrapper has no intervening Simulator command, so another inventory read here is redundant.
execFileSync(
  'scripts/ci/run-command.sh',
  [
    'ios-host-preparation',
    resolve(evidence, 'host-preparation.log'),
    '--',
    process.execPath,
    'scripts/ci/run-ios-tests.mjs',
    profile,
    runFile,
    ownerFile,
    serviceResult,
    hostConnectionTest,
  ],
  { stdio: 'inherit', env: { ...process.env, OROT_IOS_TEST_PHASE: 'prepare-ui' } },
);
const report = JSON.parse(
  execFileSync(
    'xcrun',
    ['xcresulttool', 'get', 'test-results', 'tests', '--path', serviceResult, '--compact'],
    { encoding: 'utf8' },
  ),
);
const observations = verifyIosTestResults(report, [hostConnectionTest]);
writeFileSync(
  resolve(evidence, 'host-preparation.json'),
  JSON.stringify({ profile, observations }, null, 2) + '\n',
);
// Xcode 27 ships Device Hub. Its installed bundle is diagnostic information; no unsupported device-selection argument is sent.
const guiApplication = existsSync(resolve(developer, '../Applications/DeviceHub.app'))
  ? 'DeviceHub'
  : 'unavailable';
let guiLaunch = 'unavailable';
if (guiApplication === 'DeviceHub') {
  // Launch Services may initialize the hosted GUI connection. No undocumented device-selection argument or preference is used.
  const { output } = await readCommand(
    'open',
    ['-a', resolve(developer, '../Applications/DeviceHub.app')],
    guiLaunchLimitMs,
  );
  // A successful launch alone does not prove a selected destination or Accessibility; the original XCUI cases still decide that result.
  if (output === null) console.log('IOS_UI_GUI_LAUNCH unavailable');
  else guiLaunch = 'opened';
}
let screenshot = 'unavailable';
try {
  // Its time shows how long the Simulator still answered after preparation.
  const image = resolve(evidence, 'initial-simulator.png');
  if (!(await tryIosSimulatorCommand(['io', owner.udid, 'screenshot', image], screenshotLimitMs)))
    throw new Error('Simulator screenshot was not taken in time');
  const bytes = readFileSync(image);
  if (
    bytes.length < 32 ||
    bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
    bytes.readUInt32BE(16) === 0 ||
    bytes.readUInt32BE(20) === 0
  )
    throw new Error('Simulator screenshot did not contain PNG image dimensions');
  screenshot = 'captured';
} catch {
  // A rendering diagnostic is optional; only subsequent real XCUI results can prove Accessibility initialized.
  console.log('IOS_UI_INITIAL_SCREEN unavailable');
}
writeFileSync(
  metadata,
  JSON.stringify(
    {
      profile,
      udid: owner.udid,
      hostConnectionVerified: true,
      guiApplication,
      guiLaunch,
      targetedGuiLaunch: 'unsupported',
      selectedXcodeDeveloperDirectory: developer,
      screenshot,
      elapsedMs: Date.now() - started,
      // Keep elapsedMs stable for existing readers; this sibling uses a monotonic clock for comparison.
      elapsedMonotonicMs: Math.round((performance.now() - monotonicStarted) * 1000) / 1000,
    },
    null,
    2,
  ) + '\n',
);
console.log(`IOS_UI_PREPARATION elapsed_ms=${Date.now() - started} screenshot=${screenshot}`);
