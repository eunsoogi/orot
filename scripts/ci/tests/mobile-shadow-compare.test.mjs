import assert from 'node:assert/strict';
import test from 'node:test';
import { SELECTOR_SOURCES, resolveSelectorVersion } from '../mobile-selector-version.mjs';
import {
  REQUIRED_QUALIFYING_PAIRED_RUNS,
  compareShadowWithAuthoritative,
  evaluatePilotReadiness,
  mergeAuthoritativeShardResults,
  sanitizeJestResults,
} from '../mobile-shadow-compare.mjs';

test('sanitizeJestResults strips sensitive messages and retains only paths, status, and duration', () => {
  const sanitized = sanitizeJestResults(
    {
      numTotalTestSuites: 2,
      testResults: [
        {
          name: '/repo/apps/mobile/src/a.test.ts',
          status: 'passed',
          startTime: 1000,
          endTime: 1250,
          message: 'SECRET_PATIENT_NOTE_DO_NOT_PERSIST',
          assertionResults: [{ failureMessages: ['SENSITIVE_TOKEN'] }],
        },
        {
          name: '/repo/apps/mobile/src/b.test.ts',
          status: 'failed',
          startTime: 2000,
          endTime: 2400,
          message: 'Expected health token 12345',
        },
      ],
    },
    '/repo',
  );

  const serialized = JSON.stringify(sanitized);
  assert.equal(sanitized.complete, true);
  assert.deepEqual(sanitized.passedTests, ['apps/mobile/src/a.test.ts']);
  assert.deepEqual(sanitized.failedTests, ['apps/mobile/src/b.test.ts']);
  assert.equal(sanitized.durationMs, 650);
  assert.doesNotMatch(serialized, /SECRET_PATIENT_NOTE|SENSITIVE_TOKEN|12345/);
});

test('detector catches seeded omission in both shadow selection and same-PR pass reuse (AC3 proof)', () => {
  const authoritative = mergeAuthoritativeShardResults(
    [
      {
        complete: true,
        passedTests: ['apps/mobile/src/a.test.ts'],
        failedTests: ['apps/mobile/src/seededMiss.test.ts'],
        durationMs: 500,
      },
      {
        complete: true,
        passedTests: ['apps/mobile/src/c.test.ts'],
        failedTests: ['apps/mobile/src/seededReuseMiss.test.ts'],
        durationMs: 600,
      },
      {
        complete: true,
        passedTests: ['apps/mobile/src/d.test.ts'],
        failedTests: [],
        durationMs: 400,
      },
    ],
    3,
  );

  // Seeded omission: seededMiss.test.ts is omitted from selectedTests, and
  // seededReuseMiss.test.ts is proposed for same-PR pass reuse skip despite failing.
  const shadowPlan = {
    complete: true,
    mode: 'shadow-selected',
    baseSha: '1'.repeat(40),
    headSha: '2'.repeat(40),
    mapCommitSha: '1'.repeat(40),
    totalTests: 5,
    selectedCount: 2,
    selectedFraction: 0.4,
    selectedTests: ['apps/mobile/src/a.test.ts', 'apps/mobile/src/seededReuseMiss.test.ts'],
    samePrReuse: {
      priorSha: '0'.repeat(40),
      proposedReuseSkippedTests: ['apps/mobile/src/seededReuseMiss.test.ts'],
    },
  };

  const report = compareShadowWithAuthoritative({
    shadowPlan,
    authoritativeResult: authoritative,
    prNumber: 4276,
  });

  assert.equal(report.comparisonStatus, 'completed');
  assert.equal(report.qualifying, true);
  assert.equal(report.hasFalseNegative, true);
  assert.equal(report.fullTestingRequired, true);
  assert.deepEqual(report.selectionFalseNegatives, ['apps/mobile/src/seededMiss.test.ts']);
  assert.deepEqual(report.reuseFalseNegatives, ['apps/mobile/src/seededReuseMiss.test.ts']);
  assert.deepEqual(report.falseNegatives, [
    'apps/mobile/src/seededMiss.test.ts',
    'apps/mobile/src/seededReuseMiss.test.ts',
  ]);
});

test('incomplete shard comparisons are excluded and 200-run gate enforces zero misses', () => {
  const incompleteAuth = mergeAuthoritativeShardResults(
    [
      {
        complete: true,
        passedTests: ['apps/mobile/src/a.test.ts'],
        failedTests: [],
        durationMs: 100,
      },
    ],
    3,
  );
  const incompleteReport = compareShadowWithAuthoritative({
    shadowPlan: { complete: true, selectedTests: ['apps/mobile/src/a.test.ts'], totalTests: 1 },
    authoritativeResult: incompleteAuth,
    prNumber: 1,
    headSha: 'a'.repeat(40),
  });
  assert.equal(incompleteReport.comparisonStatus, 'incomplete');
  assert.equal(incompleteReport.qualifying, false);

  const selectorVersion = resolveSelectorVersion();
  const cleanRun = (idx) => ({
    comparisonStatus: 'completed',
    qualifying: true,
    selectorVersion,
    headSha: String(idx).padStart(40, '0'),
    falseNegatives: [],
  });

  // 199 clean runs + 5 incomplete runs must NOT qualify.
  const under200 = [
    ...Array.from({ length: REQUIRED_QUALIFYING_PAIRED_RUNS - 1 }, (_, i) => cleanRun(i)),
    ...Array.from({ length: 5 }, () => incompleteReport),
  ];
  const underResult = evaluatePilotReadiness(under200);
  assert.equal(underResult.readyForSelection, false);
  assert.equal(underResult.fullTestingRequired, true);
  assert.equal(underResult.completedRuns, 199);
  assert.equal(underResult.excludedIncompleteCount, 5);

  // 200 clean runs qualify.
  const clean200 = Array.from({ length: REQUIRED_QUALIFYING_PAIRED_RUNS }, (_, i) => cleanRun(i));
  const cleanResult = evaluatePilotReadiness(clean200);
  assert.equal(cleanResult.readyForSelection, true);
  assert.equal(cleanResult.totalFalseNegatives, 0);

  // Even 1 seeded false negative among 200 completed runs keeps full testing in force.
  const withSeededMiss = [
    ...clean200.slice(0, 199),
    {
      comparisonStatus: 'completed',
      qualifying: true,
      selectorVersion,
      headSha: 'f'.repeat(40),
      falseNegatives: ['apps/mobile/src/seededMiss.test.ts'],
    },
  ];
  const missResult = evaluatePilotReadiness(withSeededMiss);
  assert.equal(missResult.readyForSelection, false);
  assert.equal(missResult.fullTestingRequired, true);
  assert.equal(missResult.reason, 'false-negative-detected');
  assert.equal(missResult.totalFalseNegatives, 1);
});

test('a changed selector starts a new sample without earlier clean runs or misses', () => {
  const run = (selectorVersion, falseNegatives = []) => ({
    comparisonStatus: 'completed',
    qualifying: true,
    headSha: 'a'.repeat(40),
    falseNegatives,
    ...(selectorVersion ? { selectorVersion } : {}),
  });
  const current = resolveSelectorVersion();
  const earlier = [
    ...Array.from({ length: REQUIRED_QUALIFYING_PAIRED_RUNS }, () => run('0'.repeat(64))),
    // Reports from before versioning name no selector at all.
    ...Array.from({ length: REQUIRED_QUALIFYING_PAIRED_RUNS }, () => run(null)),
    run(null, ['apps/mobile/src/missed.test.ts']),
  ];

  const mixed = evaluatePilotReadiness([...earlier, run(current)]);
  assert.equal(mixed.readyForSelection, false);
  assert.equal(mixed.reason, 'insufficient-qualifying-runs');
  assert.equal(mixed.completedRuns, 1);
  assert.equal(mixed.excludedOtherSelectorCount, earlier.length);
  assert.equal(evaluatePilotReadiness(earlier, { selectorVersion: null }).completedRuns, 0);

  const miss = evaluatePilotReadiness([
    ...Array.from({ length: REQUIRED_QUALIFYING_PAIRED_RUNS }, () => run(current)),
    run(current, ['apps/mobile/src/missed.test.ts']),
  ]);
  assert.equal(miss.reason, 'false-negative-detected');
});

test('every selector source changes the version, and reports carry it', () => {
  const original = resolveSelectorVersion(() => 'original');
  for (const changed of SELECTOR_SOURCES) {
    const version = resolveSelectorVersion((path) => (path === changed ? 'edited' : 'original'));
    assert.notEqual(version, original, changed);
  }
  const report = compareShadowWithAuthoritative({
    shadowPlan: { complete: true, selectorVersion: original, selectedTests: [] },
    authoritativeResult: { complete: true, passedTests: [], failedTests: [], totalSuites: 1 },
  });
  assert.equal(report.selectorVersion, original);
});
