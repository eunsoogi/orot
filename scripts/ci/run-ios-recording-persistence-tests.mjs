import {
  readVerifiedIosTestProduct,
  runIosPersistence,
  writeIosPhaseReceipt,
  createIosEvidenceDirectory,
  runIosRecordedPhase,
} from './lib/iosTestRunner.mjs';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSpeechJourneyAttachment as readAttachment } from './speech-journey-test-phases.mjs';
import { executeRecordingPersistencePhases } from './recording-persistence-test-phases.mjs';
import { ensureIosFixtureInstalled, runIosFixtureCommand } from './ios-test-scoped-reset.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (!output || !existsSync(runFile) || existsSync(output))
  throw new Error(
    'Recording persistence requires verified products, ownership and a new evidence directory',
  );
const { owner, application } = readVerifiedIosTestProduct('core', runFile, ownerFile);
ensureIosFixtureInstalled('core', owner, application);
const directory = createIosEvidenceDirectory(output);
const observations = [];
const started = Date.now();
let phase = 0;
await runIosPersistence({
  directory,
  started,
  observations,
  execute: () =>
    executeRecordingPersistencePhases({
      async reset() {
        const receipt = await runIosFixtureCommand('core', owner, 'reset');
        writeFileSync(
          join(directory, 'initial-reset.json'),
          JSON.stringify(receipt, null, 2) + '\n',
        );
      },
      async run(identifier, baseline) {
        const name = String(++phase).padStart(2, '0');
        const attachments = runIosRecordedPhase({
          directory,
          name,
          label: 'recording-persistence-' + name,
          profile: 'core',
          runFile,
          ownerFile,
          identifiers: [identifier],
          environment: () => ({
            ...process.env,
            OROT_IOS_RECORDING_PHASE: baseline ? 'read' : 'seed',
            ...(baseline ? { TEST_RUNNER_OROT_RECORDING_BASELINE: JSON.stringify(baseline) } : {}),
          }),
          observations,
        });
        const result = readAttachment(
          attachments,
          identifier,
          owner.udid,
          baseline ? 'recording-persistence-restored' : 'recording-persistence-seeded',
        );
        writeIosPhaseReceipt(directory, name, result);
        return result;
      },
    }),
  reset: () => runIosFixtureCommand('core', owner, 'reset'),
  cleanupFailureLabel: 'Recording cleanup also failed: ',
});
console.log(
  `IOS_RECORDING_PERSISTENCE_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
