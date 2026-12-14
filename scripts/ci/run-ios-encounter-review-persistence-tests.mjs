import {
  readVerifiedIosTestProduct,
  runIosPersistence,
  writeIosPhaseReceipt,
  createIosEvidenceDirectory,
  runIosRecordedPhase,
} from './lib/iosTestRunner.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readSpeechJourneyAttachment as readAttachment } from './speech-journey-test-phases.mjs';
import { executeEncounterReviewPersistencePhases } from './encounter-review-persistence-test-phases.mjs';
import { resetIosTestFixtureContainer } from './ios-test-fixture-container.mjs';
import { runIosFixtureCommand } from './ios-test-scoped-reset.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (!output || !existsSync(runFile) || !existsSync(ownerFile) || existsSync(output))
  throw new Error(
    'Encounter review requires verified products, ownership and a new evidence directory',
  );
const { owner, application } = readVerifiedIosTestProduct('core', runFile, ownerFile);
const runId = randomUUID();
const fixtureIdentifier = 'test-persistence-' + randomUUID();
const directory = createIosEvidenceDirectory(output);
const observations = [];
const started = Date.now();
let phaseIndex = 0;
await runIosPersistence({
  directory,
  started,
  observations,
  execute: () =>
    executeEncounterReviewPersistencePhases({
      runId,
      fixtureIdentifier,
      reset() {
        // This is an independent owned cohort, so existing graph-only test records cannot alter its conflicts.
        resetIosTestFixtureContainer('core', owner, application, { statePersistence: true });
      },
      async run(identifier, phase, previousPids) {
        const name = String(++phaseIndex).padStart(2, '0');
        const attachments = runIosRecordedPhase({
          directory,
          name,
          label: 'encounter-review-' + name,
          profile: 'core',
          runFile,
          ownerFile,
          identifiers: [identifier],
          environment: () => ({
            ...process.env,
            OROT_IOS_ENCOUNTER_REVIEW_PHASE: phase,
            TEST_RUNNER_OROT_ENCOUNTER_REVIEW_RUN_ID: runId,
            TEST_RUNNER_OROT_ENCOUNTER_REVIEW_FIXTURE: fixtureIdentifier,
            TEST_RUNNER_OROT_ENCOUNTER_REVIEW_PREVIOUS_PIDS: JSON.stringify(previousPids),
          }),
          observations,
        });
        const receipt = readAttachment(
          attachments,
          identifier,
          owner.udid,
          'encounter-review-' + phase,
        );
        writeIosPhaseReceipt(directory, name, receipt);
        return receipt;
      },
    }),
  reset: () => runIosFixtureCommand('core', owner, 'reset'),
  cleanupFailureLabel: 'Encounter review fixture cleanup also failed: ',
  details: { runId, fixtureIdentifier },
});
console.log(
  `IOS_ENCOUNTER_REVIEW_PERSISTENCE_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
