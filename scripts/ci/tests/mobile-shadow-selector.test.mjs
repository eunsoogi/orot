import assert from 'node:assert/strict';
import test from 'node:test';
import { computeShadowSelection } from '../mobile-shadow-selector.mjs';
import {
  extractChangedTranslationKeys,
  parseUnifiedZeroDiff,
} from '../mobile-test-diff-parser.mjs';

const VERSIONS = { node: '22.23.2', jest: '29.7.0', transform: 'abc123', collector: '1' };
const BASE_SHA = '1'.repeat(40);
const HEAD_SHA = '2'.repeat(40);
const NOW_MS = Date.parse('2026-12-22T00:00:00Z');

function makeMap(overrides = {}) {
  return {
    schemaVersion: 1,
    commitSha: BASE_SHA,
    branch: 'main',
    createdAt: '2026-12-21T12:00:00Z',
    versions: { ...VERSIONS },
    testCount: 4,
    tests: {
      'apps/mobile/src/alpha.test.ts': {
        files: { 'apps/mobile/src/alpha.ts': [[10, 20]] },
        translationKeys: ['alpha.title'],
        dynamicTranslationAccess: false,
      },
      'apps/mobile/src/beta.test.ts': {
        files: {
          'apps/mobile/src/beta.ts': [
            [1, 5],
            [30, 40],
          ],
        },
        translationKeys: ['beta.label'],
        dynamicTranslationAccess: false,
      },
      'apps/mobile/src/dynamicI18n.test.ts': {
        files: {
          'apps/mobile/src/i18n/dietKo.ts': [[1, 1]],
          'apps/mobile/src/i18n/ko.ts': [[1, 10]],
        },
        translationKeys: [],
        dynamicTranslationAccess: true,
      },
      'apps/mobile/src/reader.test.ts': {
        files: {},
        translationKeys: [],
        dynamicTranslationAccess: false,
      },
    },
    ...overrides,
  };
}

const ALL_TESTS = [
  'apps/mobile/src/alpha.test.ts',
  'apps/mobile/src/beta.test.ts',
  'apps/mobile/src/dynamicI18n.test.ts',
  'apps/mobile/src/reader.test.ts',
];

test('maps deletions, added branches, new/deleted tests, and always includes direct readers', () => {
  const diffText = [
    'diff --git a/apps/mobile/src/alpha.ts b/apps/mobile/src/alpha.ts',
    '--- a/apps/mobile/src/alpha.ts',
    '+++ b/apps/mobile/src/alpha.ts',
    '@@ -15,2 +14,0 @@',
    '-const deletedA = 1;',
    '-const deletedB = 2;',
    'diff --git a/apps/mobile/src/beta.ts b/apps/mobile/src/beta.ts',
    '--- a/apps/mobile/src/beta.ts',
    '+++ b/apps/mobile/src/beta.ts',
    '@@ -35,0 +36,2 @@',
    '+if (extraBranch) {',
    '+  return true;',
    'diff --git a/apps/mobile/src/removed.test.ts b/apps/mobile/src/removed.test.ts',
    'deleted file mode 100644',
    'diff --git a/apps/mobile/src/newFeature.test.ts b/apps/mobile/src/newFeature.test.ts',
    'new file mode 100644',
  ].join('\n');

  const diffEntries = parseUnifiedZeroDiff(diffText);
  const headTests = [...ALL_TESTS, 'apps/mobile/src/newFeature.test.ts'];
  const plan = computeShadowSelection({
    map: makeMap(),
    diffEntries,
    allHeadTests: headTests,
    directReaders: ['apps/mobile/src/reader.test.ts'],
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    currentVersions: VERSIONS,
    nowMs: NOW_MS,
  });

  assert.equal(plan.mode, 'shadow-selected');
  assert.equal(plan.fullTestingRequired, true);
  assert.deepEqual(plan.deletedTests, ['apps/mobile/src/removed.test.ts']);
  assert.deepEqual(plan.selectedTests, [
    'apps/mobile/src/alpha.test.ts',
    'apps/mobile/src/beta.test.ts',
    'apps/mobile/src/newFeature.test.ts',
    'apps/mobile/src/reader.test.ts',
  ]);
});

test('selects per-key translation consumers and dynamic-key tests without running unrelated tests', () => {
  const oldCatalog =
    "export const dietKo = { 'alpha.title': '구', 'beta.label': '유지' } as const;";
  const newCatalog =
    "export const dietKo = { 'alpha.title': '신', 'beta.label': '유지' } as const;";
  const keyDiff = extractChangedTranslationKeys(oldCatalog, newCatalog);
  assert.equal(keyDiff.mappable, true);
  assert.deepEqual(keyDiff.changedKeys, ['alpha.title']);

  const plan = computeShadowSelection({
    map: makeMap(),
    diffEntries: [
      {
        status: 'modified',
        oldPath: 'apps/mobile/src/i18n/dietKo.ts',
        newPath: 'apps/mobile/src/i18n/dietKo.ts',
        isBinary: false,
        hunks: [
          { oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, removedLines: [], addedLines: [] },
        ],
      },
    ],
    allHeadTests: ALL_TESTS,
    directReaders: ['apps/mobile/src/reader.test.ts'],
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    currentVersions: VERSIONS,
    readFileAtRev: (sha) => (sha === BASE_SHA ? oldCatalog : newCatalog),
    previousPrRun: { headSha: '3'.repeat(40), passedTests: ALL_TESTS },
    nowMs: NOW_MS,
  });

  assert.equal(plan.mode, 'shadow-selected');
  assert.deepEqual(plan.selectedTests, [
    'apps/mobile/src/alpha.test.ts',
    'apps/mobile/src/dynamicI18n.test.ts',
    'apps/mobile/src/reader.test.ts',
  ]);
  // beta.test.ts passed on prior SHA and was not selected, so same-PR reuse proposes skipping it.
  assert.deepEqual(plan.samePrReuse.proposedReuseSkippedTests, ['apps/mobile/src/beta.test.ts']);
});

test('fails closed to full testing on missing/stale map, version mismatch, config, setup, fixture, or ambiguous i18n', () => {
  const scenarios = [
    { name: 'missing-map', map: null, diffEntries: [], expected: 'missing-map' },
    {
      name: 'stale-map',
      map: makeMap({ createdAt: '2026-12-01T00:00:00Z' }),
      diffEntries: [],
      expected: 'stale-map',
    },
    {
      name: 'version-mismatch',
      map: makeMap({ versions: { ...VERSIONS, transform: 'old-hash' } }),
      diffEntries: [],
      expected: 'map-version-mismatch:transform',
    },
    {
      name: 'lockfile-change',
      map: makeMap(),
      diffEntries: [
        {
          status: 'modified',
          oldPath: 'pnpm-lock.yaml',
          newPath: 'pnpm-lock.yaml',
          isBinary: false,
          hunks: [],
        },
      ],
      expected: 'config-or-shared-setup:pnpm-lock.yaml',
    },
    {
      name: 'shared-setup-change',
      map: makeMap(),
      diffEntries: [
        {
          status: 'modified',
          oldPath: 'apps/mobile/test-support/withMigratedDatabase.ts',
          newPath: 'apps/mobile/test-support/withMigratedDatabase.ts',
          isBinary: false,
          hunks: [],
        },
      ],
      expected: 'config-or-shared-setup:apps/mobile/test-support/withMigratedDatabase.ts',
    },
    {
      name: 'fixture-change',
      map: makeMap(),
      diffEntries: [
        {
          status: 'modified',
          oldPath: 'apps/mobile/src/diet/fixture.json',
          newPath: 'apps/mobile/src/diet/fixture.json',
          isBinary: false,
          hunks: [],
        },
      ],
      expected: 'unresolved-fixture:apps/mobile/src/diet/fixture.json',
    },
    {
      name: 'ambiguous-i18n-spread',
      map: makeMap(),
      diffEntries: [
        {
          status: 'modified',
          oldPath: 'apps/mobile/src/i18n/ko.ts',
          newPath: 'apps/mobile/src/i18n/ko.ts',
          isBinary: false,
          hunks: [],
        },
      ],
      readFileAtRev: (sha) =>
        sha === BASE_SHA
          ? 'export const ko = { ...aKo };'
          : 'export const ko = { ...aKo, ...bKo };',
      expected: 'unmappable-i18n:apps/mobile/src/i18n/ko.ts',
    },
  ];

  for (const s of scenarios) {
    const plan = computeShadowSelection({
      map: s.map,
      diffEntries: s.diffEntries,
      allHeadTests: ALL_TESTS,
      directReaders: ['apps/mobile/src/reader.test.ts'],
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
      currentVersions: VERSIONS,
      readFileAtRev: s.readFileAtRev ?? null,
      previousPrRun: { headSha: '3'.repeat(40), passedTests: ALL_TESTS },
      nowMs: NOW_MS,
    });
    assert.equal(plan.mode, 'full-fallback', s.name);
    assert.equal(plan.selectedCount, ALL_TESTS.length, s.name);
    assert.equal(plan.samePrReuse.proposedReuseSkippedCount, 0, s.name);
    assert.ok(plan.fallbackReasons.includes(s.expected), `${s.name}: got ${plan.fallbackReasons}`);
  }
});
