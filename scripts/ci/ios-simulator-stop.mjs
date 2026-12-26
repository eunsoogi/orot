// Name a Simulator that stopped before a test could start. CoreSimulator can shut a booted device down on
// its own, and without this record the job looks like a failed test and does not say what was found.
import { spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { readSimulatorCommands } from './ios-simulator-commands.mjs';
import { readRuntimeMount } from './ios-simulator-runtime-mount.mjs';
import { writeSimulatorStop } from './ios-simulator-stop-record.mjs';
import { verifyIosTestSimulator } from './ios-test-simulator.mjs';
import { verifyIosSimulatorOwnerContract } from './ios-test-cohorts.mjs';
import { readStages } from './ios-job-stages.mjs';

// The services that mount runtimes and own the device. They run on the host, so a stopped device can be examined.
const servicePredicate = [
  'CoreSimulatorService',
  'simdiskimaged',
  'cryptexd',
  'launchd_sim',
  'DeviceHub',
]
  .map((name) => `process == "${name}"`)
  .join(' OR ');
const serviceLogMs = 60_000;
/** The failure still has to end its processes before the stage does, or the stage counts as timed out. */
const stageEndReserveMs = 15_000;
const fallbackWindowMs = 5 * 60_000;

const describeLastCommand = (lastCommand) =>
  lastCommand
    ? `The last successful Simulator command was "simctl ${lastCommand.arguments.join(' ')}" at ${lastCommand.at}.`
    : 'No earlier successful Simulator command is recorded.';

export function simulatorStopMessage({
  state,
  observedAt,
  runtimeAvailable,
  lastCommand,
  earlierFailure,
}) {
  return (
    `The Simulator stopped before the test could start: state ${state || 'unknown'} at ${observedAt}` +
    `${runtimeAvailable ? '' : ', and its runtime was unavailable'}. ${describeLastCommand(lastCommand)} ` +
    (earlierFailure
      ? 'An earlier test invocation of this job had already failed.'
      : 'This is a setup failure, not a test result.')
  );
}

const finishedInvocations = (env) =>
  (env.OROT_JOB_STAGES ? readStages(env.OROT_JOB_STAGES) : []).filter(
    ({ stage, event }) => stage === 'test-invocation' && event === 'finished',
  );

/** Say what the check found when it shows no state. That does not prove a stop, so nothing is recorded as one. */
function reportUnconfirmedState(inventory, lastCommand) {
  const found = inventory
    ? { state: 'missing', observedAt: inventory.observedAt }
    : { state: 'lookup-failed', observedAt: new Date().toISOString() };
  const text = inventory
    ? `state missing, because the device is not in the Simulator list${inventory.runtime.isAvailable ? '' : ' and its runtime was unavailable'}`
    : 'state lookup failed, because the Simulator list could not be read';
  console.error('IOS_SIMULATOR_STATE_UNCONFIRMED ' + JSON.stringify({ ...found, lastCommand }));
  console.log(
    `::error title=Simulator state not confirmed before the test::${text}, at ${found.observedAt}. ` +
      describeLastCommand(lastCommand),
  );
}

/** Save the host log from the last XCTest invocation on, which covers the end of app preparation. */
function saveServiceLog(path, invocation, now, env) {
  const stageEnd = Number(env.OROT_JOB_STAGE_ENDS_AT_MS || Infinity);
  const timeout = Math.floor(Math.min(serviceLogMs, stageEnd - stageEndReserveMs - now));
  if (timeout <= 0) {
    console.error('IOS_SIMULATOR_SERVICE_LOG skipped, because the stage is about to end');
    return;
  }
  const recent = invocation && now - invocation.at < fallbackWindowMs;
  const start = Math.floor((recent ? invocation.startedAt : now - fallbackWindowMs) / 1000);
  let output;
  try {
    output = openSync(path, 'wx');
    // Write directly to the file, so that a slow query that is ended keeps what it had found.
    const { status, error } = spawnSync(
      'log',
      [
        'show',
        '--style',
        'compact',
        '--info',
        '--start',
        `@${start}`,
        '--predicate',
        servicePredicate,
      ],
      { stdio: ['ignore', output, output], timeout },
    );
    if (error || status !== 0)
      console.error(`IOS_SIMULATOR_SERVICE_LOG incomplete status=${status} ${error?.code ?? ''}`);
  } catch (error) {
    console.error('IOS_SIMULATOR_SERVICE_LOG unavailable ' + (error.code ?? 'unknown'));
  } finally {
    if (output !== undefined) closeSync(output);
  }
}

/**
 * Return the owned device when it is booted. Otherwise record what was found and throw the setup failure.
 * Only a device that was seen can count as stopped: a failed command or a foreign device keeps its own error.
 */
export function requireBootedIosTestSimulator(
  owner,
  profile,
  evidencePath,
  { env = process.env, unstartedInvocation = false } = {},
) {
  // Read this first: the inventory below succeeds even when the device is gone.
  const lastCommand = readSimulatorCommands(env).at(-1) ?? null;
  // An owner that breaks its contract is not a state of the device.
  verifyIosSimulatorOwnerContract(owner, profile);
  let inventory;
  let failure;
  try {
    const device = verifyIosTestSimulator(owner, profile, {
      onInventory: (value) => (inventory = value),
    });
    if (device.state === 'Booted') return device;
  } catch (error) {
    if (!inventory?.device) reportUnconfirmedState(inventory, lastCommand);
    // A runtime that vanished takes its device down too; every other rejection is not a stop.
    if (inventory?.device?.name !== owner.name || inventory.runtime.isAvailable) throw error;
    failure = error;
  }
  const invocations = finishedInvocations(env);
  // An invocation that started no case is the subject of this check, not an earlier failure.
  const earlier = unstartedInvocation ? invocations.slice(0, -1) : invocations;
  const stop = {
    udid: owner.udid,
    state: inventory.device.state ?? null,
    observedAt: inventory.observedAt,
    runtimeAvailable: inventory.runtime.isAvailable,
    runtimeMount: readRuntimeMount(owner),
    lastCommand,
    earlierFailure: earlier.some(({ outcome }) => outcome !== 'completed'),
  };
  const message = simulatorStopMessage(stop);
  console.error('IOS_SIMULATOR_STOPPED ' + JSON.stringify(stop));
  console.log(`::error title=Simulator stopped before the test::${message}`);
  // Write the record before the slower log query, because the job can end during it.
  writeSimulatorStop({ ...stop, message }, env);
  saveServiceLog(evidencePath + '.simulator-service.log', invocations.at(-1), Date.now(), env);
  throw new Error(message, { cause: failure });
}

/**
 * After a failed invocation without any result of a requested case, look at the device once more. The device
 * can also stop while Xcode starts, and Xcode then reports a failed test that never ran. A case that has a
 * result keeps it, and an unreadable result bundle keeps the failure of Xcode.
 */
export function explainUnstartedIosTests({ requested, readObservations, requireBooted }) {
  let observations;
  try {
    observations = readObservations();
  } catch {
    return;
  }
  if (!observations.some(({ identifier }) => requested.includes(identifier)))
    requireBooted({ unstartedInvocation: true });
}
