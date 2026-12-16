import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { systemDisplayModeTest } from './ios-acceptance-diagnostic-inventory.mjs';
import { iosTestSelectionProfile } from './ios-test-config.mjs';
import { hasInstalledApp } from './ios-test-fixture-container.mjs';
import { executeIosFixtureSession } from './ios-test-fixture-session.mjs';
import { runIosSimulatorCommand, verifyIosTestSimulator } from './ios-test-simulator.mjs';

const change = 'change-system-appearance';
const restore = 'restore-system-appearance';

export function verifySystemAppearanceSelection(profile, tests, fixtureSession, env) {
  if (!tests.includes(systemDisplayModeTest)) return;
  if (
    profile !== 'core' ||
    tests.length !== 1 ||
    !fixtureSession ||
    !['light', 'dark'].includes(env.TEST_RUNNER_OROT_IOS_SYSTEM_APPEARANCE_BASELINE)
  )
    throw new Error('System display mode requires run-ios-system-appearance-test.mjs');
}

/** Run the one system display mode journey on a fresh owned Core-family destination.
 * Compact and wide reuse Core's selection check; ownership is still verified for the named profile. */
export async function runSystemAppearanceTest(
  { runFile, ownerFile, results, profile = 'core' },
  {
    verify = verifyIosTestSimulator,
    simctl = runIosSimulatorCommand,
    execute = executeIosFixtureSession,
  } = {},
) {
  if (iosTestSelectionProfile(profile) !== 'core')
    throw new Error('System appearance requires a Core, compact or wide destination');
  const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
  const ownedCommand = (command, ...args) => {
    if (verify(owner, profile).state !== 'Booted')
      throw new Error('System appearance requires its booted owned Core Simulator');
    return simctl([command, owner.udid, ...args]);
  };
  const appearance = (next) => {
    if (next) ownedCommand('ui', 'appearance', next);
    const observed = ownedCommand('ui', 'appearance').trim();
    if (next && observed !== next)
      throw new Error('Unexpected Simulator appearance readback: ' + observed);
    return observed;
  };

  if (owner.cohort !== undefined || hasInstalledApp(ownedCommand))
    throw new Error('System appearance requires a fresh owned Core Simulator');
  const baseline = appearance();
  if (!['light', 'dark'].includes(baseline))
    throw new Error('A concrete starting Simulator appearance is required');
  const changed = baseline === 'light' ? 'dark' : 'light';
  let progress = 0;
  let changeAttempted = false;
  let completed = false;
  let cleanupFailure;
  let result;
  try {
    result = await execute({
      identifiers: [systemDisplayModeTest],
      command: [
        process.execPath,
        fileURLToPath(new URL('./run-ios-tests.mjs', import.meta.url)),
        profile,
        runFile,
        ownerFile,
        results,
        systemDisplayModeTest,
      ],
      activeStages: [change, restore],
      environment: { TEST_RUNNER_OROT_IOS_SYSTEM_APPEARANCE_BASELINE: baseline },
      handle({ stage, passed }) {
        switch (stage) {
          case change:
            if (progress !== 0 || appearance() !== baseline)
              throw new Error(
                'Unexpected Simulator state before the first System appearance change',
              );
            changeAttempted = true;
            console.log('IOS_SYSTEM_APPEARANCE change=' + appearance(changed));
            progress = 1;
            break;
          case restore:
            if (progress !== 1 || appearance() !== changed)
              throw new Error('Unexpected Simulator state before restoring System appearance');
            console.log('IOS_SYSTEM_APPEARANCE restore=' + appearance(baseline));
            progress = 2;
            break;
          case 'complete':
            if (passed && (progress !== 2 || appearance() !== baseline))
              throw new Error('Test completed without the verified System appearance transitions');
            completed = passed;
        }
      },
    });
  } finally {
    if (changeAttempted) {
      try {
        const observed = appearance();
        console.log(
          'IOS_SYSTEM_APPEARANCE cleanup=' +
            (observed === baseline ? observed : appearance(baseline)),
        );
      } catch (error) {
        cleanupFailure = error;
        console.error('System appearance cleanup failed:', error);
      }
    }
  }
  if (result.status !== 0 || result.failure || !completed || cleanupFailure)
    throw new Error(result.failure ?? 'System appearance test failed or did not complete');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [runFile, ownerFile, results, profile = 'core', ...extra] = process.argv.slice(2);
  if (!results || extra.length)
    throw new Error(
      'Usage: run-ios-system-appearance-test.mjs <xctestrun> <owner-file> <xcresult> [core|compact|wide]',
    );
  await runSystemAppearanceTest({ runFile, ownerFile, results, profile });
}
