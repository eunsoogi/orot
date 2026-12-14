import {
  readIosTestOwner,
  createIosEvidenceDirectory,
  runIosRecordedPhase,
} from './lib/iosTestRunner.mjs';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyIosTestSimulator } from './ios-test-simulator.mjs';
import {
  executeSpeechJourneyPhases,
  readSpeechJourneyAttachment,
} from './speech-journey-test-phases.mjs';

const [runFile, ownerFile, output] = process.argv.slice(2);
if (!output || !existsSync(runFile) || existsSync(output))
  throw new Error(
    'Speech journey requires verified products, ownership and a new evidence directory',
  );
const owner = readIosTestOwner(ownerFile);
const directory = createIosEvidenceDirectory(output);
const observations = [];
const started = Date.now();
let phase = 0;
const results = await executeSpeechJourneyPhases(async (identifier, baseline) => {
  if (verifyIosTestSimulator(owner, 'speech').state !== 'Booted')
    throw new Error('Speech journey requires its booted owned destination');
  const name = String(++phase).padStart(2, '0');
  const attachments = runIosRecordedPhase({
    directory,
    name,
    label: 'speech-journey-' + name,
    profile: 'speech',
    runFile,
    ownerFile,
    identifiers: [identifier],
    environment: () => ({
      ...process.env,
      OROT_IOS_SPEECH_PHASE: baseline ? 'readback' : 'ui',
      ...(baseline ? { TEST_RUNNER_OROT_SPEECH_BASELINE: JSON.stringify(baseline) } : {}),
    }),
    observations,
  });
  return readSpeechJourneyAttachment(
    attachments,
    identifier,
    owner.udid,
    baseline ? 'automatic-persisted-relaunch' : 'automatic-saved-result',
  );
});
writeFileSync(
  join(directory, 'results.json'),
  JSON.stringify(
    {
      profile: 'speech',
      observations,
      results,
      elapsedMs: Date.now() - started,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `IOS_SPEECH_JOURNEY_VERIFIED passed=${observations.length} elapsed_ms=${Date.now() - started}`,
);
