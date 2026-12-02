import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iosTestConfig } from './ios-test-config.mjs';
import { iosTestCohort, verifyIosSimulatorOwnerContract } from './ios-test-cohorts.mjs';
import { confirmIosBootStatus, observeIosBootMigrationMarker } from './ios-test-boot-readiness.mjs';
import { iosTestResourceSampler } from './ios-test-resources.mjs';
import { verifyIosCleanupInventory } from './ios-test-cleanup-evidence.mjs';
import {
  iosPreparationFailure,
  iosPreparationInventory,
  recordIosPreparationDiagnostic,
} from './ios-test-preparation-diagnostics.mjs';

/** Preserve command failures and stdout while reporting each public simctl operation separately on stderr. */
export function runIosSimulatorCommand(args, options = {}) {
  const started = performance.now();
  const operation = { operation: 'simctl', arguments: args, timestamp: new Date().toISOString() };
  console.error(JSON.stringify({ ...operation, phase: 'started' }));
  let failure;
  try {
    return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', ...options });
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    console.error(
      JSON.stringify({
        ...operation,
        phase: 'finished',
        timestamp: new Date().toISOString(),
        elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
        status: failure ? (failure.status ?? null) : 0,
        signal: failure?.signal ?? null,
        errorCode: failure?.code ?? null,
      }),
    );
  }
}
function simctl(...args) {
  return runIosSimulatorCommand(args).trim();
}

/** Keep Apple's boot progress visible while reserving process snapshots for the boot boundaries. */
async function bootOwnedSimulator(owner, profile, ownerPath) {
  // A periodic `ps` can outlive bootstatus and hold shutdown; retain the initial and failure snapshots.
  const stopSampling = await iosTestResourceSampler(ownerPath + '.boot.resources.jsonl', {
    skipDuringProcessSnapshot: true,
  });
  let stage = 'boot';
  let bootReadinessConfirmed = false;
  let failure;
  try {
    simctl('boot', owner.udid);
    stage = 'bootstatus';
    const args = ['bootstatus', owner.udid, '-b'];
    const operation = { operation: 'simctl', arguments: args };
    const started = performance.now();
    console.error(
      JSON.stringify({ ...operation, timestamp: new Date().toISOString(), phase: 'started' }),
    );
    const command = spawn('xcrun', ['simctl', ...args], { stdio: ['inherit', 'pipe', 'pipe'] });
    const sawMigrationMarker = observeIosBootMigrationMarker(
      command,
      process.stdout,
      process.stderr,
    );
    const outcome = await new Promise((accept, reject) => {
      command.once('error', reject);
      command.once('close', (status, signal) => accept({ status, signal }));
    });
    console.error(
      JSON.stringify({
        ...operation,
        timestamp: new Date().toISOString(),
        phase: 'finished',
        elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
        ...outcome,
        migrationFailed: sawMigrationMarker(),
      }),
    );
    if (sawMigrationMarker() && outcome.status === 0 && !outcome.signal) stage = 'boot-readiness';
    confirmIosBootStatus(outcome, {
      migrationFailed: sawMigrationMarker(),
      verifyOwner: (options) => verifyIosTestSimulator(owner, profile, options),
      run: runIosSimulatorCommand,
      // Validate the public response without emitting app metadata in preparation diagnostics.
      lintInventory: (input, options) =>
        execFileSync('plutil', ['-lint', '--', '-'], {
          ...options,
          input,
          stdio: ['pipe', 'ignore', 'ignore'],
        }),
      diagnose: (record) =>
        recordIosPreparationDiagnostic(record, ownerPath + '.preparation.jsonl'),
    });
    bootReadinessConfirmed = true;
  } catch (error) {
    failure = error;
    recordIosPreparationDiagnostic(
      { event: 'boot-failed', stage, ...iosPreparationFailure(error) },
      ownerPath + '.preparation.jsonl',
    );
  } finally {
    try {
      await stopSampling({ skipFinalProcessSnapshot: bootReadinessConfirmed });
    } catch (error) {
      // A resource sidecar failure must not replace the original boot failure or signal.
      failure ??= error;
      recordIosPreparationDiagnostic({
        event: 'resource-write-failed',
        ...iosPreparationFailure(error),
      });
    }
  }
  if (failure) throw failure;
}
function inventory(owner, devices) {
  const device = devices[owner.runtime]?.find((item) => item.udid === owner.udid);
  if (!device || device.name !== owner.name || device.deviceTypeIdentifier !== owner.device)
    throw new Error('iOS simulator ownership mismatch');
  return device;
}

export function verifyIosTestSimulator(
  owner,
  profile,
  { timeout, killSignal, stdio, diagnosticPath, onInventory } = {},
) {
  const config = verifyIosSimulatorOwnerContract(owner, profile);
  // One fresh public inventory contains both boundaries. Never cache it across mutations.
  const snapshot = JSON.parse(
    runIosSimulatorCommand(['list', '-j'], { timeout, killSignal, stdio }),
  );
  const observedRuntime = snapshot.runtimes.find((item) => item.identifier === config.runtime);
  const runtime = snapshot.runtimes.find(
    (item) => item.identifier === config.runtime && item.isAvailable,
  );
  const candidate = snapshot.devices[config.runtime]?.find((item) => item.udid === owner.udid);
  try {
    onInventory?.({
      observedAt: new Date().toISOString(),
      runtime: {
        identifier: observedRuntime?.identifier ?? null,
        buildversion: observedRuntime?.buildversion ?? null,
        approvedBuild: config.runtimeBuild ?? null,
        isAvailable: observedRuntime?.isAvailable === true,
      },
      device: candidate && {
        udid: candidate.udid,
        name: candidate.name,
        deviceTypeIdentifier: candidate.deviceTypeIdentifier,
        state: candidate.state,
      },
    });
  } catch {
    // A diagnostic observer cannot change the result of the ownership check.
  }
  if (!runtime || (config.runtimeBuild && runtime.buildversion !== config.runtimeBuild))
    throw new Error('Approved integration test runtime is unavailable');
  const device = inventory(owner, snapshot.devices);
  if (diagnosticPath)
    recordIosPreparationDiagnostic(
      iosPreparationInventory(owner, snapshot, device, runtime),
      diagnosticPath,
    );
  return device;
}

const [command, profile, path] = process.argv.slice(2);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!path)
    throw new Error(
      'Usage: ios-test-simulator.mjs <prepare|verify|cleanup> <profile> <owner-file>',
    );
  const ownerPath = resolve(path);
  if (command === 'prepare' || command === 'prepare-cohort') {
    if (existsSync(ownerPath)) throw new Error('iOS simulator ownership file already exists');
    const cohort = command === 'prepare-cohort' ? iosTestCohort(profile) : null;
    const config = cohort?.config ?? iosTestConfig(profile);
    const name = `OrotTests-${cohort ? 'cohort-' : ''}${profile}-${process.env.GITHUB_RUN_ID ?? 'local'}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`;
    const owner = {
      ...(cohort ? { cohort: profile, profiles: cohort.profiles } : { profile }),
      runtime: config.runtime,
      device: config.device,
      name,
    };
    // Fail before creation if the approved runtime is missing; never substitute another runtime.
    const runtimes = JSON.parse(simctl('list', 'runtimes', '-j')).runtimes;
    if (
      !runtimes.some(
        (item) =>
          item.identifier === config.runtime &&
          item.isAvailable &&
          (!config.runtimeBuild || item.buildversion === config.runtimeBuild),
      )
    )
      throw new Error('Approved integration test runtime is unavailable');
    if (
      process.env.GITHUB_ACTIONS === 'true' &&
      process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    ) {
      // Apple documents this public command as the readiness barrier for runtime caches.
      // Complete the selected cache before boot so its compiler cannot compete with the new Simulator.
      // Never force regeneration, touch another runtime, or change a local/self-hosted machine.
      const stopSampling = await iosTestResourceSampler(ownerPath + '.runtime.resources.jsonl');
      try {
        runIosSimulatorCommand(['runtime', 'dyld_shared_cache', 'update', config.runtime], {
          stdio: 'inherit',
        });
      } finally {
        await stopSampling();
      }
    }
    owner.udid = simctl('create', name, config.device, config.runtime);
    writeFileSync(ownerPath, JSON.stringify(owner, null, 2) + '\n');
    verifyIosTestSimulator(owner, cohort?.profiles[0] ?? profile, {
      diagnosticPath: ownerPath + '.preparation.jsonl',
    });
    await bootOwnedSimulator(owner, cohort?.profiles[0] ?? profile, ownerPath);
    if (process.env.GITHUB_ENV)
      writeFileSync(process.env.GITHUB_ENV, `OROT_IOS_TEST_SIMULATOR_UDID=${owner.udid}\n`, {
        flag: 'a',
      });
    console.log(JSON.stringify(owner));
  } else {
    const owner = JSON.parse(readFileSync(ownerPath, 'utf8'));
    const executionProfile = owner.cohort ? iosTestCohort(profile).profiles[0] : profile;
    if (owner.cohort && owner.cohort !== profile)
      throw new Error('iOS cohort cleanup identity mismatch');
    const device = verifyIosTestSimulator(owner, executionProfile);
    if (command === 'verify' || command === 'verify-cohort') {
      if (device.state !== 'Booted')
        throw new Error('Owned integration test simulator is not booted');
      console.log(owner.udid);
    } else if (command === 'cleanup') {
      // Cleanup is confined to the recorded device, including on test failure. Other lanes are preserved.
      if (device.state === 'Booted') simctl('shutdown', owner.udid);
      simctl('delete', owner.udid);
      // A successful delete command alone does not establish that the owned device is gone.
      const evidence = verifyIosCleanupInventory(
        owner,
        JSON.parse(simctl('list', 'devices', '-j')),
      );
      writeFileSync(ownerPath + '.cleanup.json', JSON.stringify(evidence) + '\n');
    } else throw new Error('Unknown integration simulator command');
  }
}
