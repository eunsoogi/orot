import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iosTestConfig } from '../ios-test-config.mjs';

// Drive the actual CLI with public-command fixtures; policy tests must never boot a device or sample their host.
export function run(
  bootStatus,
  hosted = false,
  cacheStatus = 0,
  blockedDiagnostic = false,
  bootStatusCode = 0,
  migrationFailure = false,
  readiness = 'unavailable',
) {
  const root = mkdtempSync(join(tmpdir(), 'orot-boot-observation-'));
  const ownerPath = join(root, 'owner.json');
  const config = iosTestConfig('speech');
  const name = 'OrotTests-cohort-speech-local-1';
  const device = { udid: 'owned-device', name, deviceTypeIdentifier: config.device };
  const runtimes = [
    { identifier: config.runtime, buildversion: config.runtimeBuild, isAvailable: true },
  ];
  const bootedDevice = { ...device, state: 'Booted', isAvailable: true };
  if (readiness === 'foreign') bootedDevice.name = 'foreign-device';
  const afterBoot = { runtimes, devices: { [config.runtime]: [bootedDevice] }, pairs: {} };
  const snapshot = { runtimes, devices: { [config.runtime]: [device] }, pairs: {} };
  if (blockedDiagnostic) mkdirSync(ownerPath + '.preparation.jsonl');
  const environment = join(root, 'github-env');
  const calls = join(root, 'calls.jsonl');
  writeFileSync(
    join(root, 'xcrun'),
    `#!${process.execPath}
const fs=require('node:fs'); const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(args)+'\\n');
const command=args[1];
if(command==='list') {
 const recovery = ${JSON.stringify(readiness)} !== 'unavailable' && args[2] === '-j' &&
   fs.readFileSync(${JSON.stringify(calls)},'utf8').includes('"bootstatus"');
 console.log(recovery ? ${JSON.stringify(JSON.stringify(afterBoot))} : ${JSON.stringify(JSON.stringify(snapshot))});
}
else if(command==='create')console.log('owned-device');
else if(command==='runtime') { console.log('Runtime shared cache ready'); process.exit(${cacheStatus}); }
else if(command==='spawn') {
 if (args.slice(2).join(' ') !== 'owned-device launchctl list') process.exit(99);
 console.log('172\t0\tcom.apple.SpringBoard');
}
else if(command==='listapps') {
 if (args[2] !== 'owned-device') process.exit(99);
 console.log('{\\n  CFBundleIdentifier = "test.app";\\n}');
}
else if(command==='boot')process.exit(${bootStatusCode});
else if(command==='bootstatus') {
 console.log('Waiting for Data Migration');
 if(${Boolean(migrationFailure)}) { process[${JSON.stringify(migrationFailure || 'stdout')}].write('\\tData Migration '); process[${JSON.stringify(migrationFailure || 'stdout')}].write('Failed\\n'); }
 else if(${bootStatus === 0}) console.log('Finished');
 if(${blockedDiagnostic}){const file=${JSON.stringify(ownerPath + '.boot.resources.jsonl')};fs.unlinkSync(file);fs.mkdirSync(file);}
 ${typeof bootStatus === 'string' ? `process.kill(process.pid,${JSON.stringify(bootStatus)});` : `process.exit(${bootStatus});`}
}

else if(command!=='boot')process.exit(99);
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(root, 'plutil'),
    `#!${process.execPath}
const fs=require('node:fs'); const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(['plutil',...args])+'\\n');
if (args.join(' ') !== '-lint -- -' || !fs.readFileSync(0,'utf8').includes('CFBundleIdentifier')) process.exit(99);
`,
    { mode: 0o755 },
  );
  for (const program of ['vm_stat', 'sysctl', 'ps'])
    writeFileSync(
      join(root, program),
      `#!${process.execPath}\nconsole.log('synthetic ${program}');\n`,
      {
        mode: 0o755,
      },
    );
  const outcome = spawnSync(
    process.execPath,
    ['scripts/ci/ios-test-simulator.mjs', 'prepare-cohort', 'speech', ownerPath],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: root + ':' + process.env.PATH,
        GITHUB_RUN_ID: 'local',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_ENV: environment,
        GITHUB_ACTIONS: String(hosted),
        RUNNER_ENVIRONMENT: hosted ? 'github-hosted' : 'self-hosted',
      },
    },
  );
  return {
    root,
    ownerPath,
    environment,
    outcome,
    calls: readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse),
  };
}
