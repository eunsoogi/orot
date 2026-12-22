import { classifyMobileChange } from './mobile-change-inputs.mjs';
import { resolveSelectorVersion } from './mobile-selector-version.mjs';
import { MOBILE_TEST_MAP_SCHEMA_VERSION } from './mobile-test-map-collector.mjs';
import { hunkToBaseLineRange, matchI18nCatalogTests } from './mobile-test-diff-parser.mjs';

const DEFAULT_MAX_MAP_AGE_HOURS = 168;

const NON_CATALOG_I18N_FILES = new Set([
  'index.ts',
  'dateDisplay.ts',
  'healthDuration.ts',
  'healthMeasurementDisplay.ts',
  'heartRateDisplay.ts',
  'koreanSubjectName.ts',
  'navigation.ts',
  'generatedMaterialTitles.ts',
]);

function isI18nCatalogCandidate(relPath) {
  return (
    relPath.startsWith('apps/mobile/src/i18n/') &&
    relPath.endsWith('.ts') &&
    !relPath.includes('/__tests__/') &&
    !NON_CATALOG_I18N_FILES.has(relPath.slice('apps/mobile/src/i18n/'.length))
  );
}

const isSharedTestSupportPath = (relPath) => /^apps\/mobile\/src\/.+\/testSupport\//.test(relPath);

function rangesOverlap(ranges, targetStart, targetEnd) {
  for (const [start, end] of ranges) {
    if (start <= targetEnd && end >= targetStart) return true;
  }
  return false;
}

/** Validate map schema, commit SHA, tool/transform versions, and freshness. */
export function validateTestMap(
  map,
  currentVersions,
  { nowMs = Date.now(), maxMapAgeHours = DEFAULT_MAX_MAP_AGE_HOURS } = {},
) {
  const reasons = [];
  if (!map || typeof map !== 'object') return ['missing-map'];
  if (map.schemaVersion !== MOBILE_TEST_MAP_SCHEMA_VERSION) reasons.push('map-schema-mismatch');
  if (typeof map.commitSha !== 'string' || !/^[0-9a-f]{40,64}$/i.test(map.commitSha)) {
    reasons.push('map-invalid-commit-sha');
  }
  if (!map.tests || typeof map.tests !== 'object' || Object.keys(map.tests).length === 0) {
    reasons.push('map-empty-tests');
  }
  const mv = map.versions ?? {};
  for (const key of ['node', 'jest', 'transform', 'collector']) {
    if (mv[key] !== currentVersions[key]) reasons.push(`map-version-mismatch:${key}`);
  }
  const createdMs = Date.parse(map.createdAt ?? '');
  if (!Number.isFinite(createdMs)) reasons.push('map-invalid-timestamp');
  else if (nowMs - createdMs > maxMapAgeHours * 3600 * 1000) reasons.push('stale-map');
  return reasons;
}

function addReason(reasonsMap, testFile, reason) {
  let set = reasonsMap.get(testFile);
  if (!set) reasonsMap.set(testFile, (set = new Set()));
  set.add(reason);
}

function matchLineChanges(testsMap, entry, headTestSet) {
  const matched = [];
  const basePath = entry.oldPath;
  const targetRanges =
    entry.hunks.length > 0 ? entry.hunks.map(hunkToBaseLineRange) : [[1, Number.MAX_SAFE_INTEGER]];
  for (const [testFile, record] of Object.entries(testsMap)) {
    if (!headTestSet.has(testFile)) continue;
    const covered = record.files?.[basePath];
    if (!covered || covered.length === 0) continue;
    if (targetRanges.some(([start, end]) => rangesOverlap(covered, start, end))) {
      matched.push(testFile);
    }
  }
  return matched;
}

/**
 * Compute a shadow test selection plan for the change from `diffBaseSha` to `diffHeadSha`.
 * Recorded lines are only valid in the map's own revision, so callers compare from there; `baseSha`
 * and `headSha` identify the pull request in the report. Never skips authoritative tests; a
 * missing/stale map or any change that the map cannot explain forces `mode: 'full-fallback'`.
 */
export function computeShadowSelection({
  map,
  diffEntries,
  allHeadTests,
  directReaders,
  baseSha,
  headSha,
  diffBaseSha = baseSha,
  diffHeadSha = headSha,
  currentVersions,
  readFileAtRev = null,
  previousPrRun = null,
  nowMs = Date.now(),
  maxMapAgeHours = DEFAULT_MAX_MAP_AGE_HOURS,
}) {
  const startMs = Date.now();
  const sortedAllTests = [...new Set(allHeadTests)].sort();
  const headTestSet = new Set(sortedAllTests);
  const fallbackReasons = new Set(validateTestMap(map, currentVersions, { nowMs, maxMapAgeHours }));
  const unresolvedInputs = [];
  const deletedTests = [];
  const selectedReasons = new Map();

  if (!Array.isArray(diffEntries)) fallbackReasons.add('diff-unavailable');

  for (const reader of directReaders ?? []) {
    if (headTestSet.has(reader)) addReason(selectedReasons, reader, 'direct-file-reader');
  }

  if (fallbackReasons.size === 0) {
    const mappedFiles = new Set(
      Object.values(map.tests).flatMap((t) => Object.keys(t.files ?? {})),
    );
    const requireFull = (path, label, reason) => {
      unresolvedInputs.push({ path, reason });
      fallbackReasons.add(`${label}:${path}`);
    };
    for (const test of sortedAllTests) {
      // Without recorded lines there is no evidence that any change leaves this test alone.
      if (Object.keys(map.tests[test]?.files ?? {}).length === 0) {
        addReason(selectedReasons, test, 'no-recorded-lines');
      }
    }

    for (const entry of diffEntries) {
      const change = classifyMobileChange(entry, mappedFiles);
      if (change.kind === 'ignored') continue;
      if (change.kind === 'unresolved') {
        requireFull(change.path, change.label, change.reason);
        continue;
      }
      if (change.kind === 'test') {
        if (entry.status === 'deleted') deletedTests.push(entry.oldPath);
        else if (headTestSet.has(entry.newPath)) {
          addReason(selectedReasons, entry.newPath, 'changed-or-new-test');
        }
        continue;
      }

      if (isSharedTestSupportPath(entry.newPath)) {
        const mappedHits = matchLineChanges(map.tests, entry, headTestSet);
        if (mappedHits.length === 0) {
          requireFull(entry.newPath, 'unmapped-test-support', 'unmapped-test-support');
        }
        for (const t of mappedHits) addReason(selectedReasons, t, 'shared-test-support-line');
        continue;
      }

      if (isI18nCatalogCandidate(entry.newPath) && readFileAtRev) {
        const i18nRes = matchI18nCatalogTests(
          map.tests,
          entry,
          headTestSet,
          diffBaseSha,
          diffHeadSha,
          readFileAtRev,
        );
        if (!i18nRes.mappable) requireFull(entry.newPath, 'unmappable-i18n', i18nRes.reason);
        for (const m of i18nRes.matches) addReason(selectedReasons, m.testFile, m.reason);
        continue;
      }

      for (const testFile of matchLineChanges(map.tests, entry, headTestSet)) {
        addReason(selectedReasons, testFile, 'executed-line');
      }
    }
  }

  const isFallback = fallbackReasons.size > 0;
  const selectedTests = isFallback ? sortedAllTests : [...selectedReasons.keys()].sort();
  const reasonCounts = Object.create(null);
  if (isFallback) reasonCounts['full-fallback'] = selectedTests.length;
  else {
    for (const reasons of selectedReasons.values()) {
      for (const r of reasons) reasonCounts[r] = (reasonCounts[r] ?? 0) + 1;
    }
  }

  const selectedSet = new Set(selectedTests);
  const proposedReuseSkippedTests =
    !isFallback && Array.isArray(previousPrRun?.passedTests)
      ? previousPrRun.passedTests.filter((t) => headTestSet.has(t) && !selectedSet.has(t)).sort()
      : [];

  return {
    schemaVersion: MOBILE_TEST_MAP_SCHEMA_VERSION,
    selectorVersion: resolveSelectorVersion(),
    complete: true,
    mode: isFallback ? 'full-fallback' : 'shadow-selected',
    fullTestingRequired: true,
    baseSha,
    headSha,
    mapCommitSha: map?.commitSha ?? null,
    diffBaseSha,
    diffHeadSha,
    fallbackReasons: [...fallbackReasons].sort(),
    unresolvedInputs,
    deletedTests: deletedTests.sort(),
    totalTests: sortedAllTests.length,
    selectedCount: selectedTests.length,
    selectedFraction:
      sortedAllTests.length > 0
        ? Number((selectedTests.length / sortedAllTests.length).toFixed(4))
        : 1,
    directReaderCount: (directReaders ?? []).filter((r) => headTestSet.has(r)).length,
    reasonCounts,
    selectedTests,
    samePrReuse: {
      priorSha: previousPrRun?.headSha ?? null,
      proposedReuseSkippedCount: proposedReuseSkippedTests.length,
      proposedReuseSkippedTests,
    },
    durationMs: Date.now() - startMs,
  };
}
