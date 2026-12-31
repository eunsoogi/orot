// Give the booted Simulator of a finished cohort to the next cohort of the same job.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { iosTestCohort } from './ios-test-cohorts.mjs';
import { runIosSimulatorCommand, verifyIosTestSimulator } from './ios-test-simulator.mjs';

const [cohort, ownerPath, next, nextOwnerPath] = process.argv.slice(2);
if (!nextOwnerPath)
  throw new Error(
    'Usage: ios-simulator-hand-over.mjs <cohort> <owner-file> <next-cohort> <next-owner-file>',
  );
if (existsSync(nextOwnerPath)) throw new Error('iOS simulator ownership file already exists');
const owner = JSON.parse(readFileSync(ownerPath, 'utf8'));
const { config, profiles } = iosTestCohort(next);
if (
  owner.cohort !== cohort ||
  config.runtime !== owner.runtime ||
  config.device !== owner.device ||
  verifyIosTestSimulator(owner, iosTestCohort(cohort).profiles[0]).state !== 'Booted'
)
  throw new Error('iOS cohorts can share only their own booted Simulator of the same destination');
const name = owner.name.replace(`cohort-${cohort}-`, `cohort-${next}-`);
const nextOwner = { ...owner, cohort: next, profiles, name };
runIosSimulatorCommand(['rename', owner.udid, name]);
verifyIosTestSimulator(nextOwner, profiles[0]);
copyFileSync(ownerPath + '.preparation.jsonl', nextOwnerPath + '.preparation.jsonl');
// The next cohort deletes the device and proves its absence.
writeFileSync(
  ownerPath + '.cleanup.json',
  JSON.stringify({ udid: owner.udid, handedTo: next }) + '\n',
);
// Written last, so the next cohort boots its own device when any step before this fails.
writeFileSync(nextOwnerPath, JSON.stringify(nextOwner, null, 2) + '\n');
