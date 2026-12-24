// Workflow steps of the hosted Release test cache: key, prepare, save-key.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iosXcodeVersion } from './ios-test-config.mjs';
import { readStages, recordStage } from './ios-job-stages.mjs';
import {
  countCacheNotes,
  finalizeTestCompileCache,
  prepareTestCompileCache,
  testCompileCacheKeys,
  testCompileCachePath,
  testCompileCachePolicy,
  testCompileCacheSaveKey,
} from './ios-test-compile-cache.mjs';

const recordPath = 'artifacts/ios-focus/compile-cache.jsonl';
const record = (entry) => {
  recordStage(entry, { OROT_JOB_STAGES: recordPath });
  console.log('IOS_TEST_COMPILE_CACHE ' + JSON.stringify(entry));
};
const recorded = (step) => readStages(recordPath).findLast((entry) => entry.step === step);

function writeOutputs(entries) {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(entries).map(([name, value]) => `${name}=${value}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''));
}

function observeToolchain(env) {
  const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
  const [, version, build] =
    run('xcodebuild', ['-version']).match(/^Xcode (\S+)\nBuild version (\S+)$/) ?? [];
  if (version !== iosXcodeVersion) throw new Error('The compile cache needs the pinned Xcode');
  return {
    runnerOs: env.RUNNER_OS,
    runnerArch: env.RUNNER_ARCH,
    developerDir: env.DEVELOPER_DIR ?? '',
    xcodeBuild: build,
    sdkBuild: run('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-build-version']),
  };
}

function key(env) {
  const policy = testCompileCachePolicy(env.PROFILE, env.COMPILE_CACHE);
  if (!policy.enabled) {
    record({ step: 'key', ...policy });
    writeOutputs({ enabled: 'false' });
    return;
  }
  const toolchain = observeToolchain(env);
  const keys = testCompileCacheKeys(toolchain);
  record({ step: 'key', ...policy, ...keys, toolchain });
  writeOutputs({ enabled: 'true', path: testCompileCachePath, ...keys });
}

function prepare(env) {
  const { key: wanted, toolchain } = recorded('key');
  const matchedKey = env.MATCHED_KEY || null;
  record({
    step: 'prepare',
    matchedKey,
    ...prepareTestCompileCache(testCompileCachePath, { key: wanted, matchedKey, toolchain }),
  });
}

function saveKey(env) {
  const chosen = recorded('key');
  const prepared = recorded('prepare');
  const compile = readStages(env.OROT_JOB_STAGES).findLast(
    (entry) => entry.stage === 'compile' && entry.event === 'finished',
  );
  const notes = countCacheNotes('artifacts/ios-focus/DerivedData/Logs/Build');
  let saveable = { saveKey: '', reason: chosen?.enabled ? 'not-prepared' : 'cache-off' };
  if (chosen?.enabled && prepared)
    saveable = testCompileCacheSaveKey({
      key: chosen.key,
      classification: prepared.classification,
      outcome: compile?.outcome,
      ref: env.GITHUB_REF,
      runId: env.GITHUB_RUN_ID,
      attempt: env.GITHUB_RUN_ATTEMPT,
      secondsSinceCheckout: (Date.now() - Number(env.OROT_JOB_STARTED_AT_MS)) / 1000,
    });
  if (saveable.saveKey) {
    const written = finalizeTestCompileCache(testCompileCachePath, chosen.toolchain);
    if (written.saveable) saveable.bytes = written.totalBytes;
    else saveable = { saveKey: '', reason: written.reason, bytes: written.totalBytes };
  }
  const classification = prepared?.classification ?? 'off';
  const compileSeconds = compile ? (compile.at - compile.startedAt) / 1000 : null;
  record({ step: 'save-key', classification, compileSeconds, notes, ...saveable });
  writeOutputs({ save_key: saveable.saveKey, path: testCompileCachePath });
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `Compile cache: ${classification}. Compile: ${compileSeconds ?? 'unknown'} s. ` +
        `Cache hits: ${notes?.hits ?? 'unknown'}, misses: ${notes?.misses ?? 'unknown'}. ` +
        `Stored: ${saveable.saveKey || 'no'} (${saveable.reason}).\n`,
    );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const commands = { key, prepare, 'save-key': saveKey };
  const command = commands[process.argv[2]];
  if (!command) throw new Error('Usage: ios-test-compile-cache-cli.mjs <key|prepare|save-key>');
  command(process.env);
}
