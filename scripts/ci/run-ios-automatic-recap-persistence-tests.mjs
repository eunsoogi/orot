import {
  readVerifiedIosTestProduct,
  runIosPersistence,
  writeIosPhaseReceipt,
  createIosEvidenceDirectory,
  runIosRecordedPhase,
} from './lib/iosTestRunner.mjs';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSpeechJourneyAttachment } from './speech-journey-test-phases.mjs';
import { executeAutomaticRecapPersistencePhases } from './automatic-recap-persistence-test-phases.mjs';
import { ensureIosFixtureInstalled, runIosFixtureCommand } from './ios-test-scoped-reset.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (
  !runFile ||
  !ownerFile ||
  !output ||
  !existsSync(runFile) ||
  !existsSync(ownerFile) ||
  existsSync(output)
)
  throw new Error(
    'Automatic Recap requires verified products, an owned destination and a new evidence directory',
  );
const { owner, application } = readVerifiedIosTestProduct('core', runFile, ownerFile);
ensureIosFixtureInstalled('core', owner, application);
const directory = createIosEvidenceDirectory(output);
const observations = [];
const started = Date.now();
const { TEST_RUNNER_OROT_AUTOMATIC_RECAP_BASELINE: ignoredBaseline, ...baseEnvironment } =
  process.env;
void ignoredBaseline;
let index = 0;
await runIosPersistence({
  directory,
  started,
  observations,
  execute: async () => {
    const reset = await runIosFixtureCommand('core', owner, 'reset');
    writeFileSync(join(directory, 'initial-reset.json'), JSON.stringify(reset, null, 2) + '\n');
    return executeAutomaticRecapPersistencePhases(async (identifier, baseline) => {
      const name = String(++index).padStart(2, '0');
      const attachments = runIosRecordedPhase({
        directory,
        name,
        label: 'automatic-recap-' + name,
        profile: 'core',
        runFile,
        ownerFile,
        identifiers: [identifier],
        environment: () => ({
          ...baseEnvironment,
          ...(baseline
            ? { TEST_RUNNER_OROT_AUTOMATIC_RECAP_BASELINE: JSON.stringify(baseline) }
            : {}),
        }),
        observations,
      });
      const receipt = readSpeechJourneyAttachment(
        attachments,
        identifier,
        owner.udid,
        baseline ? 'automatic-recap-reopened' : 'automatic-recap-seed',
      );
      writeIosPhaseReceipt(directory, name, receipt);
      return receipt;
    });
  },
  reset: () => runIosFixtureCommand('core', owner, 'reset'),
  cleanupFailureLabel: 'Automatic Recap fixture cleanup also failed: ',
});
console.log(
  `IOS_AUTOMATIC_RECAP_PERSISTENCE_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
