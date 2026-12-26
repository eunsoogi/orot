// Synthetic hosted job after app preparation. No Simulator, Xcode or host log is used.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iosTestCohort } from '../../ios-test-cohorts.mjs';
import { readStages } from '../../ios-job-stages.mjs';
import { hostConnectionTest } from '../../ios-test-preparation-contract.mjs';

/** One case in the shape of `xcresulttool get test-results tests`. */
export const report = (identifier, result) => ({
  testNodes: [
    {
      nodeType: 'Unit test bundle',
      name: 'OrotIntegrationTests',
      children: [{ nodeType: 'Test Case', nodeIdentifier: identifier, result }],
    },
  ],
});
const hostPassed = report(hostConnectionTest.split('/').slice(1).join('/') + '()', 'Passed');
// Xcode reports this case when the device is gone, although no test was started.
const placeholder = report('The test runner encountered an error', 'Failed');

/**
 * Run a real hosted step after app preparation. Only Apple's commands are replaced. `inventories` lists what
 * `simctl list -j` answers one after the other, and the last answer repeats: a device state, `missing` for a
 * list without the device, or `fails` for a failed command. `taskReports` gives one task its own result by the
 * directory name of its bundle. `stopDuring` leaves a stop record while that task runs. `slowLog` never ends.
 */
export function hostedStep(
  run,
  {
    inventories,
    xcodeReport = placeholder,
    taskReports = {},
    stopDuring = 'none',
    slowLog = false,
    jobAgeMs = 600_000,
    earlier = 'completed',
    env,
  },
) {
  const root = mkdtempSync(join(tmpdir(), 'orot-simulator-stop-'));
  const bin = join(root, 'bin');
  const evidence = join(root, 'artifacts/ios-focus');
  mkdirSync(bin);
  mkdirSync(evidence, { recursive: true });
  const { config, profiles } = iosTestCohort('speech');
  const owner = {
    ...(env?.COHORT ? { cohort: 'speech', profiles } : { profile: 'speech' }),
    runtime: config.runtime,
    device: config.device,
    name: 'OrotTests-cohort-speech-fixture',
    udid: '11111111-2222-4333-8444-555555555555',
  };
  const snapshots = inventories.map(({ state, isAvailable = true, missing, fails }) => ({
    fails,
    runtimes: [{ identifier: config.runtime, buildversion: config.runtimeBuild, isAvailable }],
    devices: {
      [config.runtime]: missing
        ? []
        : [{ udid: owner.udid, name: owner.name, deviceTypeIdentifier: config.device, state }],
    },
  }));
  const calls = join(root, 'calls.jsonl');
  const program = `#!${process.execPath}
const fs=require('node:fs');const args=process.argv.slice(2);const name=require('node:path').basename(process.argv[1]);
const seen=fs.existsSync(${JSON.stringify(calls)})?fs.readFileSync(${JSON.stringify(calls)},'utf8').split('\\n').filter(line=>line.includes('"list","-j"')).length:0;
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({name,args})+'\\n');
const host=args.some(argument=>argument.includes('host-preparation')||argument.includes(${JSON.stringify(hostConnectionTest)}));
const task=Object.entries(${JSON.stringify(taskReports)}).find(([directory])=>args.some(argument=>argument.includes('/'+directory+'/')))?.[1];
const answer=host?${JSON.stringify(hostPassed)}:task??${JSON.stringify(xcodeReport)};
if(name==='xcodebuild'){const bundle=args[args.indexOf('-resultBundlePath')+1];fs.mkdirSync(bundle);
if(bundle.includes('/'+${JSON.stringify(stopDuring)}+'/'))fs.writeFileSync(require('node:path').dirname(process.env.OROT_JOB_STAGES)+'/simulator-stop.json',JSON.stringify({message:'EARLIER STOP',earlierFailure:false,stageRun:process.env.OROT_JOB_STAGE_RUN}));
process.exit(JSON.stringify(answer).includes('"Failed"')?65:0);}
if(name==='log'){console.log('synthetic service log');if(${slowLog})setTimeout(()=>{},60_000);}
else if(args[0]==='xcresulttool')console.log(JSON.stringify(answer));
else if(args[1]==='list'){const all=${JSON.stringify(snapshots)};const next=all[Math.min(seen,all.length-1)];if(next.fails)process.exit(1);console.log(JSON.stringify(next));}
else if(args[1]==='runtime')console.log(JSON.stringify({one:{runtimeIdentifier:${JSON.stringify(config.runtime)},build:${JSON.stringify(config.runtimeBuild)},kind:'Patchable Cryptex Disk Image',state:'Ready',mountPath:'/Library/Developer/CoreSimulator/Volumes/iOS'}}));
`;
  for (const name of ['xcrun', 'xcodebuild', 'open', 'log', 'ps', 'vm_stat', 'sysctl'])
    writeFileSync(join(bin, name), program, { mode: 0o755 });
  writeFileSync(join(evidence, 'simulator-owner.json'), JSON.stringify(owner));
  writeFileSync(join(root, 'products.xctestrun'), 'verified by the separate product boundary');
  const stages = join(evidence, 'stages.jsonl');
  const at = Date.now();
  writeFileSync(
    stages,
    JSON.stringify({
      stage: 'test-invocation',
      bundle: 'host-preparation.xcresult',
      event: 'finished',
      outcome: earlier,
      startedAt: at - 60_000,
      at: at - 5_000,
    }) + '\n',
  );
  const lastCommand = {
    at: '2026-12-26T05:29:12.000Z',
    arguments: ['io', owner.udid, 'screenshot'],
  };
  writeFileSync(join(evidence, 'simulator-commands.jsonl'), JSON.stringify(lastCommand) + '\n');
  const outcome = spawnSync(
    '/bin/bash',
    [
      '--noprofile',
      '--norc',
      '-e',
      '-o',
      'pipefail',
      '-c',
      run.replaceAll(/artifacts\/ios-(?:cohort|focus)/g, evidence),
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ACTIONS: 'true',
        DEVELOPER_DIR: '/Applications/Xcode_27.2.app/Contents/Developer',
        OROT_JOB_STARTED_AT_MS: String(at - jobAgeMs),
        OROT_JOB_STAGES: stages,
        TEST_RUN: join(root, 'products.xctestrun'),
        PROFILE: 'speech',
        ...env,
        PATH: bin + ':' + process.env.PATH,
      },
    },
  );
  const read = (name) => readFileSync(join(evidence, name), 'utf8');
  return {
    outcome,
    evidence,
    read,
    log: outcome.stdout + outcome.stderr,
    lastCommand,
    stage: () => readStages(stages).at(-1),
    outcomeOf: (stage) => readStages(stages).findLast((entry) => entry.stage === stage).outcome,
    stopped: () => existsSync(join(evidence, 'simulator-stop.json')),
    calls: () => readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
