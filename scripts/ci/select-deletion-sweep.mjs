import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullChecksForced } from './check-scope.mjs';
import { resolveChangedPaths } from './select-changed-paths.mjs';

/**
 * Some storage tests run an answer again for each database call, with a deletion at that call. They
 * skip a call that is shown to be equal to one that ran. A change to the code below runs every call.
 * When in doubt, a path belongs here (#4721).
 */
export const FULL_SWEEP_PATHS = Object.freeze([
  // Storage, these tests and their helpers.
  'apps/mobile/src/storage/',
  'apps/mobile/test-support/',
  'packages/',
  // The code of answers, memories and deletions that these tests run.
  'apps/mobile/src/agent/',
  'apps/mobile/src/aiFeatures/',
  'apps/mobile/src/carriedSummary/',
  'apps/mobile/src/conversationTools/',
  'apps/mobile/src/diseaseHypotheses/',
  'apps/mobile/src/encounterReview/',
  'apps/mobile/src/externalMedicalEvidence/',
  'apps/mobile/src/generatedReports/',
  'apps/mobile/src/healthEvidence/',
  'apps/mobile/src/healthkit/',
  'apps/mobile/src/localDataClear/',
  'apps/mobile/src/manualHistory/',
  'apps/mobile/src/medicalDocuments/',
  'apps/mobile/src/memory/',
  'apps/mobile/src/nextVisitQuestions/',
  'apps/mobile/src/providers/',
  'apps/mobile/src/ragConversation/',
  'apps/mobile/src/treatmentContext/',
  // These define tables at every start of the app that these tests run.
  'apps/mobile/src/assistantAppearance/appearanceSchema.ts',
  'apps/mobile/src/diet/mealMenuAutoAnalysisSetting.ts',
  'apps/mobile/src/replyNotifications/replyNotificationLedger.ts',
  // What runs these tests, and decides how.
  '.github/workflows/unit-test',
  '.nvmrc',
  'apps/mobile/babel.config.js',
  'apps/mobile/jest.config.js',
  'apps/mobile/package.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'scripts/ci/change-record.mjs',
  'scripts/ci/check-scope.mjs',
  'scripts/ci/run-test-suite.sh',
  'scripts/ci/select-changed-paths.mjs',
  'scripts/ci/select-deletion-sweep.mjs',
  'scripts/jest/',
  'vendor/patches/',
]);
/**
 * What decides that two files or two calls are equal, and what turns these checks on. Only a change
 * here also repeats each check of equal files in a pull request, because a wrong rule would hide
 * itself: the shorter way would trust it. Each path is also on the list above.
 * The scripts that read the changed paths are only on that list: a mistake in
 * them can shorten a run, but it cannot make two unlike files equal.
 */
export const EQUALITY_PATHS = Object.freeze([
  'apps/mobile/src/storage/testSupport/callsOfFlow.ts',
  'apps/mobile/src/storage/testSupport/checksAfterDeletion.ts',
  'apps/mobile/src/storage/testSupport/deletionPositions.ts',
  'apps/mobile/src/storage/testSupport/findingsByContent.ts',
  'apps/mobile/src/storage/testSupport/keptConnections.ts',
  'apps/mobile/src/storage/testSupport/lateMemoryWrites.ts',
  'apps/mobile/src/storage/testSupport/savedMemoryFile.ts',
  '.github/workflows/unit-test-lane.yml',
  '.github/workflows/unit-test.yml',
  'scripts/ci/select-deletion-sweep.mjs',
]);
const STORAGE = /^(?:apps\/mobile\/src|packages)\/storage\//;
// No sweep loads a test file from elsewhere. Shared helpers are in other directories.
const isOtherTest = (path) =>
  !STORAGE.test(path) && (path.includes('/__tests__/') || /\.test\.[jt]sx?$/.test(path));

/**
 * Decide whether the deletion sweeps run every database call (`full`), and whether they also repeat
 * the check of each equal file (`equalFiles`). Any doubt runs every call.
 */
export function selectDeletionSweep(eventName, payload, { force, runDiff } = {}) {
  if (fullChecksForced(force)) return { full: true, equalFiles: true, reason: 'repository-switch' };
  // The daily run on main covers what several merges change together.
  if (eventName === 'push')
    return { full: false, equalFiles: false, reason: 'daily-run-covers-main' };
  const comparison = resolveChangedPaths(eventName, payload, runDiff);
  if (comparison.forceAll || !comparison.complete)
    return { full: true, equalFiles: eventName !== 'pull_request', reason: comparison.reason };
  const rule = comparison.paths.find((changed) => EQUALITY_PATHS.includes(changed));
  if (rule) return { full: true, equalFiles: true, reason: rule };
  const path = comparison.paths.find(
    (changed) =>
      !isOtherTest(changed) && FULL_SWEEP_PATHS.some((prefix) => changed.startsWith(prefix)),
  );
  return { full: path !== undefined, equalFiles: false, reason: path ?? 'no-related-path' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let payload = null;
  try {
    payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    // Missing event details fail the comparison, which runs every call.
  }
  const { full, equalFiles, reason } = selectDeletionSweep(
    process.env.GITHUB_EVENT_NAME ?? '',
    payload,
    { force: process.env.OROT_FULL_DELETION_SWEEP },
  );
  const sweep = full ? 'full' : 'short';
  const equal = equalFiles ? 'repeat' : 'reuse';
  process.stdout.write(
    `Deletion sweeps: ${sweep}, checks of equal files: ${equal} (${JSON.stringify(reason)})\n`,
  );
  appendFileSync(process.env.GITHUB_OUTPUT, `deletion_sweep=${sweep}\nequal_files=${equal}\n`);
}
