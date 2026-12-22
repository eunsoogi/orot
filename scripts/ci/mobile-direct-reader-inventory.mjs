import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Helper modules under apps/mobile that directly read repository or fixture files
 * from disk rather than importing them through Jest's module graph.
 */
export const DIRECT_FILE_READER_HELPERS = [
  'apps/mobile/src/encounterReview/testSupport/nativeStockPlanWire.ts',
  'apps/mobile/test-support/loadLocalEntryPoint.ts',
  'apps/mobile/test-support/maintainedSourceFiles.ts',
  'apps/mobile/test-support/opSqliteFileQueueFixture.ts',
  'apps/mobile/test-support/opSqliteWorkerFixture.ts',
];

const DIRECT_FS_READ_PATTERN =
  /\b(readFileSync|readFile|readdirSync|readdir|createReadStream|openSync|opendirSync|opendir|globSync|glob)\s*\(/;

const HELPER_BASENAME_PATTERN =
  /\b(maintainedSourceFiles|loadLocalEntryPoint|nativeStockPlanWire)\b/;

/**
 * Full verified inventory of mobile tests that read files directly from disk or
 * through direct-reader helpers (24 direct fs readers + 7 helper-mediated readers = 31).
 * Shadow selection always includes every existing entry on every run so direct
 * filesystem contracts can never be silently missed by line or import maps.
 */
export const VERIFIED_DIRECT_FILE_READER_INVENTORY = [
  { path: 'apps/mobile/__tests__/visitNativeTestContracts.test.tsx', kind: 'fs-read' },
  { path: 'apps/mobile/e2e/__tests__/LeaseProbeOverlay.test.js', kind: 'fs-read' },
  {
    path: 'apps/mobile/src/aiFeatures/integration/__tests__/attendedRecordingConversation.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/aiFeatures/integration/__tests__/coldConversationComposition.sqlite.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/aiFeatures/integration/__tests__/displayOnlySourceHelpers.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx',
    kind: 'helper',
  },
  { path: 'apps/mobile/src/calendar/__tests__/calendarBridge.test.ts', kind: 'fs-read' },
  {
    path: 'apps/mobile/src/calendar/__tests__/scheduleTimelineNativeLockContract.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/recordingReviewWire.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/toolFreeModelSteps.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/diet/__tests__/mealMenuRecognitionBoundaries.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/generatedReports/__tests__/recentMaterialContinuation.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthEvidence/healthContext/__tests__/calendarBoundary.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/externalWorkoutImport.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/healthRecordsChartGeometry.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/localAutoSyncOwnerReplacement.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/settingsHealthAuthorizationOwner.sqlite.test.ts',
    kind: 'helper',
  },
  { path: 'apps/mobile/src/i18n/__tests__/appointmentCopy.test.js', kind: 'fs-read' },
  { path: 'apps/mobile/src/i18n/__tests__/modelSettings.test.js', kind: 'fs-read' },
  { path: 'apps/mobile/src/layout/__tests__/TitleBlurSurfaceNoTint.test.tsx', kind: 'fs-read' },
  {
    path: 'apps/mobile/src/memory/__tests__/HistoryMemoryCorrection.sqlite.test.tsx',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/memory/__tests__/savedMemoryReadDiagnostics.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/__tests__/featureVendorBoundary.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/__tests__/optionProcessingLocation.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/apiKey/__tests__/apiKeyFeatureSupport.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/selection/__tests__/NoProviderLogoFiles.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/conversationSessionListMaintenance.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/overviewReadTrace.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/periodRemovalNativeManifest.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/recentOrdinaryIndexMaintenance.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/savedMemoryShareRevision.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/storedRecordsSeenDate.test.ts',
    kind: 'fs-read+helper',
  },
];

export function isMobileTestPath(relPath) {
  return (
    typeof relPath === 'string' &&
    relPath.startsWith('apps/mobile/') &&
    /\.(test|spec)\.[jt]sx?$/.test(relPath)
  );
}

/** Enumerate all tracked and untracked mobile Jest test files in repo-relative POSIX form. */
export function listMobileTestFiles(repoRoot = DEFAULT_ROOT) {
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/mobile'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  return [...new Set(out.split('\n').filter(isMobileTestPath))]
    .filter((relPath) => existsSync(resolve(repoRoot, relPath)))
    .sort();
}

/**
 * Scan mobile test files to discover all direct filesystem readers and callers of
 * direct-reader helpers. Used both by shadow selection at runtime and by policy tests
 * to detect inventory drift.
 */
export function discoverDirectFileReaderTests(repoRoot = DEFAULT_ROOT, testFiles = null) {
  const files = testFiles ?? listMobileTestFiles(repoRoot);
  const discovered = [];
  for (const relPath of files) {
    const absPath = resolve(repoRoot, relPath);
    if (!existsSync(absPath)) continue;
    const source = readFileSync(absPath, 'utf8');
    const hasFsRead = DIRECT_FS_READ_PATTERN.test(source);
    const hasHelper = HELPER_BASENAME_PATTERN.test(source);
    if (hasFsRead || hasHelper) {
      const kind = hasFsRead && hasHelper ? 'fs-read+helper' : hasFsRead ? 'fs-read' : 'helper';
      discovered.push({ path: relPath, kind });
    }
  }
  return discovered.sort((a, b) => a.path.localeCompare(b.path));
}

/** Return the deduplicated union of verified inventory and live discovered readers present on disk. */
export function resolveActiveDirectFileReaders(repoRoot = DEFAULT_ROOT, testFiles = null) {
  const existingSet = new Set(testFiles ?? listMobileTestFiles(repoRoot));
  const combined = new Set();
  for (const entry of VERIFIED_DIRECT_FILE_READER_INVENTORY) {
    if (existingSet.has(entry.path)) combined.add(entry.path);
  }
  for (const entry of discoverDirectFileReaderTests(repoRoot, [...existingSet])) {
    combined.add(entry.path);
  }
  return [...combined].sort();
}
