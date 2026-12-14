import {
  readIosTestOwner,
  readIosTestRun,
  iosTestApplication,
  createIosEvidenceDirectory,
  runIosRecordedPhase,
} from './lib/iosTestRunner.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { iosTestConfig } from './ios-test-config.mjs';
import { verifyTestRunContract } from './ios-test-run-contract.mjs';
import { readSpeechJourneyAttachment as readAttachment } from './speech-journey-test-phases.mjs';
import { executeFixtureIsolationPhases } from './fixture-isolation-test-phases.mjs';
import {
  ensureIosFixtureInstalled,
  ownedFixtureCommand,
  runIosFixtureCommand,
} from './ios-test-scoped-reset.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (!output || !existsSync(runFile) || existsSync(output))
  throw new Error(
    'Fixture isolation requires verified products, ownership and a new evidence directory',
  );
const owner = readIosTestOwner(ownerFile);
const config = iosTestConfig('core');
verifyTestRunContract(readIosTestRun(runFile), config);
const app = iosTestApplication(runFile, config);
ensureIosFixtureInstalled('core', owner, app);
const directory = createIosEvidenceDirectory(output);
const token = randomUUID();
const observations = [];
const started = Date.now();
let phase = 0;
const receipts = await executeFixtureIsolationPhases({
  token,
  async pollute() {
    // Native permission tests still exercise prompts; this explicit grant only creates a reset-regression contaminant.
    ownedFixtureCommand('core', owner, [
      'privacy',
      owner.udid,
      'grant',
      'microphone',
      'com.orot.mobile',
    ]);
    const receipt = await runIosFixtureCommand('core', owner, 'seed', token);
    writeFileSync(join(directory, 'pollution.json'), JSON.stringify(receipt, null, 2) + '\n');
    return receipt;
  },
  async run(identifier, baseline) {
    // Permissions remain a host-owned boundary; the cold XCTest host resets its own files, keys and preferences before React.
    ownedFixtureCommand('core', owner, ['privacy', owner.udid, 'reset', 'all', 'com.orot.mobile']);
    const name = String(++phase).padStart(2, '0');
    const attachments = runIosRecordedPhase({
      directory,
      name,
      label: 'fixture-isolation-' + name,
      profile: 'core',
      runFile,
      ownerFile,
      identifiers: [identifier],
      environment: () => ({
        ...process.env,
        OROT_IOS_FIXTURE_PHASE: baseline ? 'verify' : 'seed',
        TEST_RUNNER_OROT_FIXTURE_TOKEN: token,
        ...(baseline ? { TEST_RUNNER_OROT_FIXTURE_BASELINE: JSON.stringify(baseline) } : {}),
      }),
      observations,
    });
    const result = readAttachment(
      attachments,
      identifier,
      owner.udid,
      baseline ? 'fixture-isolation-verified' : 'fixture-isolation-seeded',
    );
    writeFileSync(
      join(directory, name + '-reset.json'),
      JSON.stringify(result.reset, null, 2) + '\n',
    );
    return result;
  },
});
// The proof's newly initialized empty database is also removed before ordinary Core tests begin.
const cleanup = await runIosFixtureCommand('core', owner, 'reset');
writeFileSync(
  join(directory, 'results.json'),
  JSON.stringify(
    { profile: 'core', observations, receipts, cleanup, elapsedMs: Date.now() - started },
    null,
    2,
  ) + '\n',
);
console.log(
  `IOS_FIXTURE_ISOLATION_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
