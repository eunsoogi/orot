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
import {
  executeSharedPersistencePhases,
  sharedPersistenceBatches,
} from './shared-persistence-test-phases.mjs';
import { resetIosTestFixtureContainer } from './ios-test-fixture-container.mjs';
import { runIosFixtureCommand } from './ios-test-scoped-reset.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (!output || !existsSync(runFile) || existsSync(output))
  throw new Error(
    'Shared persistence requires verified products, ownership and a new evidence directory',
  );
const { owner, application } = readVerifiedIosTestProduct('core', runFile, ownerFile);
const fixtureIdentifier = 'test-persistence-' + randomUUID();
const memoryIdentifier = 'test-memory-' + randomUUID();
const directory = createIosEvidenceDirectory(output);
const observations = [];
const started = Date.now();
let attempted = 0;
await runIosPersistence({
  directory,
  started,
  observations,
  execute: () =>
    executeSharedPersistencePhases({
      fixtureIdentifier,
      memoryIdentifier,
      reset() {
        // Preserve first-install/key creation before the state seed; no reset is permitted between process batches.
        resetIosTestFixtureContainer('core', owner, application, { statePersistence: true });
      },
      async run(identifiers, statePhase, previousPids, recordingBaseline) {
        const index = attempted++;
        const name = String(index + 1).padStart(2, '0');
        const attachments = runIosRecordedPhase({
          directory,
          name,
          label: 'shared-persistence-' + name,
          profile: 'core',
          runFile,
          ownerFile,
          identifiers: identifiers,
          environment: () => ({
            ...process.env,
            OROT_IOS_SHARED_PERSISTENCE_PHASE: statePhase,
            OROT_IOS_STATE_PHASE: statePhase,
            TEST_RUNNER_OROT_STATE_FIXTURE: fixtureIdentifier,
            TEST_RUNNER_OROT_STATE_MEMORY_FIXTURE: memoryIdentifier,
            TEST_RUNNER_OROT_STATE_PREVIOUS_PIDS: JSON.stringify(previousPids),
            ...(index > 0 ? { OROT_IOS_RECORDING_PHASE: index === 1 ? 'seed' : 'read' } : {}),
            ...(recordingBaseline
              ? { TEST_RUNNER_OROT_RECORDING_BASELINE: JSON.stringify(recordingBaseline) }
              : {}),
          }),
          observations,
        });
        const result = {
          state: readAttachment(
            attachments,
            identifiers[0],
            owner.udid,
            'state-persistence-' + statePhase,
          ),
          ...(index > 0
            ? {
                recording: readAttachment(
                  attachments,
                  identifiers[1],
                  owner.udid,
                  index === 1 ? 'recording-persistence-seeded' : 'recording-persistence-restored',
                ),
              }
            : {}),
        };
        writeIosPhaseReceipt(directory, name, result);
        return result;
      },
    }),
  reset: () => runIosFixtureCommand('core', owner, 'reset'),
  cleanupFailureLabel: 'Shared persistence cleanup also failed: ',
  notRun: () => sharedPersistenceBatches.slice(attempted).flat(),
});
console.log(
  `IOS_SHARED_PERSISTENCE_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
