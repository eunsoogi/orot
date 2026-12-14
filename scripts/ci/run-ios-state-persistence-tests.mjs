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
import { executeStatePersistencePhases } from './state-persistence-test-phases.mjs';
import { resetIosTestFixtureContainer } from './ios-test-fixture-container.mjs';
import { runIosFixtureCommand } from './ios-test-scoped-reset.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (!output || !existsSync(runFile) || existsSync(output))
  throw new Error(
    'State persistence requires verified products, ownership and a new evidence directory',
  );
const { owner, application } = readVerifiedIosTestProduct('core', runFile, ownerFile);
const fixtureIdentifier = 'test-persistence-' + randomUUID();
const memoryIdentifier = 'test-memory-' + randomUUID();
const directory = createIosEvidenceDirectory(output);
const observations = [];
const started = Date.now();
let phase = 0;
await runIosPersistence({
  directory,
  started,
  observations,
  execute: () =>
    executeStatePersistencePhases({
      fixtureIdentifier,
      memoryIdentifier,
      reset() {
        // This requirement is specifically fresh installation and key creation; scoped reset cannot replace it.
        resetIosTestFixtureContainer('core', owner, application, { statePersistence: true });
      },
      async run(identifier, statePhase, previousPids) {
        const name = String(++phase).padStart(2, '0');
        const attachments = runIosRecordedPhase({
          directory,
          name,
          label: 'state-persistence-' + name,
          profile: 'core',
          runFile,
          ownerFile,
          identifiers: [identifier],
          environment: () => ({
            ...process.env,
            OROT_IOS_STATE_PHASE: statePhase,
            TEST_RUNNER_OROT_STATE_FIXTURE: fixtureIdentifier,
            TEST_RUNNER_OROT_STATE_MEMORY_FIXTURE: memoryIdentifier,
            TEST_RUNNER_OROT_STATE_PREVIOUS_PIDS: JSON.stringify(previousPids),
          }),
          observations,
        });
        const result = readAttachment(
          attachments,
          identifier,
          owner.udid,
          'state-persistence-' + statePhase,
        );
        writeIosPhaseReceipt(directory, name, result);
        return result;
      },
    }),
  reset: () => runIosFixtureCommand('core', owner, 'reset'),
  cleanupFailureLabel: 'State persistence cleanup also failed: ',
});
console.log(
  `IOS_STATE_PERSISTENCE_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
