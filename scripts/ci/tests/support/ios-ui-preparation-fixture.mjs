import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { iosTestConfig } from '../../ios-test-config.mjs';
import { hostConnectionTest } from '../../ios-test-preparation-contract.mjs';

// All executables and result nodes below are synthetic CLI fixtures, not integration or hosted acceptance evidence.
export function uiPreparationFixture({
  github = true,
  screenshotFailure = false,
  state = 'Booted',
  selectedDeveloper = 'provided',
  hostFailure = false,
  guiFailure = false,
  neverEnds = '',
  profile = 'speech',
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'orot-ui-preparation-'));
  const spec = iosTestConfig(profile);
  const owner = { ...spec, name: 'owned-ui-fixture', udid: '11111111-2222-4333-8444-555555555555' };
  const developer = join(root, 'SelectedXcode.app/Contents/Developer');
  mkdirSync(join(developer, '../Applications/DeviceHub.app'), { recursive: true });
  const calls = join(root, 'calls.jsonl');
  const report = {
    testNodes: [
      {
        nodeType: 'Unit test bundle',
        name: 'OrotIntegrationTests',
        children: [
          {
            nodeType: 'Test Case',
            nodeIdentifier: hostConnectionTest.split('/').slice(1).join('/') + '()',
            result: 'Passed',
          },
        ],
      },
    ],
  };
  const program = `#!${process.execPath}
const fs=require('node:fs');const args=process.argv.slice(2);const name=require('node:path').basename(process.argv[1]);
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({name,args})+'\\n');
if(name==='xcodebuild'){if(${hostFailure})process.exit(65);fs.mkdirSync(args[args.indexOf('-resultBundlePath')+1]);process.exit(0);}
if(${JSON.stringify(neverEnds)}&&[name,args[1]].includes(${JSON.stringify(neverEnds)})){setInterval(()=>{},1000);return;}
if(name==='open'){if(args.length!==2||args[0]!=='-a'||args[1]!==${JSON.stringify(join(developer, '../Applications/DeviceHub.app'))})throw new Error('Unsupported GUI launch argument');process.exit(${guiFailure ? 1 : 0});}
if(args[0]==='xcresulttool')console.log(${JSON.stringify(JSON.stringify(report))});
else if(args[1]==='list'&&args[2]==='-j')console.log(JSON.stringify({runtimes:[{identifier:${JSON.stringify(spec.runtime)},buildversion:${JSON.stringify(spec.runtimeBuild)},isAvailable:true}],devices:{[${JSON.stringify(spec.runtime)}]:[{udid:${JSON.stringify(owner.udid)},name:${JSON.stringify(owner.name)},deviceTypeIdentifier:${JSON.stringify(spec.device)},state:${JSON.stringify(state)}}]}}));
else if(args[1]==='io'){if(${screenshotFailure})process.exit(1);fs.writeFileSync(args.at(-1),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'));}
else console.log('synthetic fixture diagnostic');
`;
  for (const name of ['xcrun', 'xcodebuild', 'open', 'vm_stat', 'sysctl', 'ps'])
    writeFileSync(join(root, name), program, { mode: 0o755 });
  const ownerFile = join(root, 'owner.json');
  const runFile = join(root, 'synthetic-products.xctestrun');
  writeFileSync(ownerFile, JSON.stringify(owner));
  writeFileSync(runFile, 'synthetic verified-product input');
  const output = join(root, 'evidence');
  // Only the two limits of the optional diagnostics are shortened.
  const clock = join(root, 'clock.cjs');
  writeFileSync(
    clock,
    `const wait = globalThis.setTimeout;
globalThis.setTimeout = Object.assign((run, ms, ...rest) => wait(run, { 60000: 700, 30000: 700 }[ms] ?? ms, ...rest), wait);`,
  );
  const outcome = spawnSync(
    process.execPath,
    [resolve('scripts/ci/prepare-ios-test-ui.mjs'), profile, runFile, ownerFile, output],
    {
      encoding: 'utf8',
      timeout: 20_000,
      killSignal: 'SIGKILL',
      env: {
        ...process.env,
        ...(neverEnds ? { NODE_OPTIONS: '--require ' + JSON.stringify(clock) } : {}),
        DEVELOPER_DIR:
          selectedDeveloper === 'provided'
            ? developer
            : selectedDeveloper === 'missing'
              ? undefined
              : 'relative/Developer',
        GITHUB_ACTIONS: String(github),
        PATH: root + ':' + process.env.PATH,
      },
    },
  );
  return {
    root,
    owner,
    output,
    outcome,
    calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : [],
  };
}
