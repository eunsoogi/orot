import assert from 'node:assert/strict';
import test from 'node:test';
import { computeShadowSelection } from '../mobile-shadow-selector.mjs';
import {
  extractChangedTranslationKeys,
  parseUnifiedZeroDiff,
} from '../mobile-test-diff-parser.mjs';

const VERSIONS = { node: '22.23.2', jest: '29.7.0', transform: 'abc123', collector: '1' };
const ALPHA = 'apps/mobile/src/alpha.test.ts';
const SNAPSHOT_TEST = 'apps/mobile/src/backup/__tests__/backupContainerSnapshot.test.js';
const UNRELATED = 'apps/mobile/src/unrelated.test.ts';
const TESTS = [ALPHA, SNAPSHOT_TEST, UNRELATED];

const record = (files) => ({ files, translationKeys: [], dynamicTranslationAccess: false });
// The map records lines only below apps/mobile/src and packages/*/src, so a test whose imports all
// lie elsewhere has an empty record, exactly as the hosted map had for the missed test.
const map = {
  schemaVersion: 1,
  commitSha: '1'.repeat(40),
  createdAt: '2026-12-21T12:00:00Z',
  versions: VERSIONS,
  tests: {
    [ALPHA]: record({
      'apps/mobile/src/alpha.ts': [[10, 20]],
      'apps/mobile/src/testSupport/alphaFixture.ts': [[1, 9]],
    }),
    [SNAPSHOT_TEST]: record({}),
    [UNRELATED]: record({ 'apps/mobile/src/unrelated.ts': [[1, 5]] }),
  },
};

const HUNK = '@@ -12,1 +12,1 @@\n-old\n+new';
const DIFFS = {
  added: (path) => `diff --git a/${path} b/${path}\nnew file mode 100644\n@@ -0,0 +1,1 @@\n+new`,
  modified: (path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${HUNK}`,
  deleted: (path) =>
    `diff --git a/${path} b/${path}\ndeleted file mode 100644\n@@ -1,1 +0,0 @@\n-old`,
  renamed: (path, to = path.replace(/([^/]+)$/, 'moved-$1')) =>
    `diff --git a/${path} b/${to}\nsimilarity index 100%\nrename from ${path}\nrename to ${to}`,
};

const select = (diff, overrides = {}) =>
  computeShadowSelection({
    map,
    diffEntries: parseUnifiedZeroDiff(diff),
    allHeadTests: TESTS,
    directReaders: [],
    baseSha: '1'.repeat(40),
    headSha: '2'.repeat(40),
    currentVersions: VERSIONS,
    nowMs: Date.parse('2026-12-22T00:00:00Z'),
    ...overrides,
  });

test('every kind of change to a path outside the line map runs all tests', () => {
  const paths = [
    'apps/mobile/e2e/backupContainerSnapshot.js',
    'apps/mobile/e2e/testRoute.ts',
    'apps/mobile/App.tsx',
    'apps/mobile/__tests__/navigationFixture.ts',
    'apps/mobile/eslint/eslint-plugin-orot-design/index.js',
    'apps/mobile/ios/OrotMobile/Info.plist',
    'packages/domain/__tests__/testFixtures.ts',
    'scripts/evaluation/visit-questions/privacy.cjs',
    'scripts/ci/run-test-suite.sh',
    '.github/workflows/unit-test-lane.yml',
    'an-unknown-directory/input.ts',
  ];
  for (const path of paths) {
    for (const [status, diff] of Object.entries(DIFFS)) {
      const plan = select(diff(path));
      assert.equal(plan.mode, 'full-fallback', `${status} ${path}`);
      assert.deepEqual(plan.selectedTests, TESTS, `${status} ${path}`);
    }
  }
});

test('a deleted, renamed or added source runs all tests because mocks resolve it without its lines', () => {
  const path = 'apps/mobile/src/alpha.ts';
  for (const status of ['added', 'deleted', 'renamed']) {
    assert.equal(select(DIFFS[status](path)).mode, 'full-fallback', status);
    const helper = 'apps/mobile/src/testSupport/alphaFixture.ts';
    assert.equal(select(DIFFS[status](helper)).mode, 'full-fallback', `${status} helper`);
  }
  const helperToTest = DIFFS.renamed('apps/mobile/src/alphaHelper.ts', ALPHA);
  assert.equal(select(helperToTest).mode, 'full-fallback');
  const testToHelper = DIFFS.renamed(ALPHA, 'apps/mobile/src/alphaHelper.ts');
  assert.equal(select(testToHelper).mode, 'full-fallback');
});

test('an edited source that no test has recorded runs all tests', () => {
  const plan = select(DIFFS.modified('apps/mobile/src/onlyMocked.ts'));
  assert.deepEqual(plan.fallbackReasons, ['unmapped-source:apps/mobile/src/onlyMocked.ts']);
});

test('a recorded edit still selects only its tests and the tests without recorded lines', () => {
  const plan = select(DIFFS.modified('apps/mobile/src/alpha.ts'));
  assert.equal(plan.mode, 'shadow-selected');
  assert.deepEqual(plan.selectedTests, [ALPHA, SNAPSHOT_TEST]);
  const added = 'apps/mobile/src/mergedAfterMap.test.ts';
  const withNewTest = select(DIFFS.modified('apps/mobile/src/alpha.ts'), {
    allHeadTests: [...TESTS, added],
  });
  assert.ok(withNewTest.selectedTests.includes(added));
});

test('documentation alone does not require unrelated tests', () => {
  for (const path of ['docs/backup.md', 'README.md', 'docs/assets/overview.png']) {
    const plan = select(DIFFS.modified(path));
    assert.equal(plan.mode, 'shadow-selected', path);
    assert.ok(!plan.selectedTests.includes(UNRELATED), path);
  }
  assert.equal(select(DIFFS.modified('docs/evaluation/runner.mjs')).mode, 'full-fallback');
});

test('catalog edits that the key parser cannot read are not treated as unchanged', () => {
  const catalog = (value) =>
    `import { names } from './names';\nexport const memoryKo = { 'a.b': '값', 'a.c': ${value} } as const;`;
  for (const [before, after] of [
    ['`원본 ${names.report}`', '`새 원본 ${names.report}`'],
    ['names.report', 'names.summary'],
  ]) {
    assert.equal(extractChangedTranslationKeys(catalog(before), catalog(after)).mappable, false);
  }
  const commented = catalog("'다' /* reviewed */");
  assert.deepEqual(extractChangedTranslationKeys(catalog("'나'"), commented).changedKeys, ['a.c']);
});
