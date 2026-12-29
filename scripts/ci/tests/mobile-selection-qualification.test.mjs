import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { completeRunSeconds, countComparisons } from '../collect-mobile-qualification.mjs';
import {
  currentVersions,
  evaluateQualification,
  QUALIFICATION_PATH,
  readQualification,
  REUSE_SOURCES,
} from '../mobile-selection-qualification.mjs';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import {
  compareShadowWithAuthoritative,
  mergeAuthoritativeShardResults,
} from '../mobile-shadow-compare.mjs';
import { SELECTOR_SOURCES } from '../mobile-selector-version.mjs';
import { DIGESTS, qualificationRecord, sha } from './mobile-selection-fixtures.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const evaluate = (record) =>
  evaluateQualification(typeof record === 'string' ? record : JSON.stringify(record), DIGESTS);

test('the tracked record qualifies the selector that it names and never enables reuse', () => {
  const text = readFileSync(join(root, QUALIFICATION_PATH), 'utf8');
  const { selection, reuse } = JSON.parse(text);
  // Judge the record against its own versions: a later selector change must only switch it off.
  const result = evaluateQualification(text, { selection: selection.source, reuse: reuse.source });
  assert.equal(result.selection, true, result.reason);
  assert.equal(result.reuse, false);
});

test('missing, unreadable, short, missed, costly or outdated evidence permits nothing', () => {
  const clean = qualificationRecord();
  const comparisons = clean.selection.comparisons;
  const withRows = (rows) => ({ ...clean, selection: { ...clean.selection, comparisons: rows } });
  const refused = [
    ['{', /unreadable/],
    [{ ...clean, schemaVersion: 2 }, /unreadable/],
    [{ ...clean, report: 'https://example.com/report' }, /report-missing/],
    [withRows(comparisons.slice(1)), /insufficient-qualifying-runs 199\/200/],
    [withRows(comparisons.slice(0, 25)), /insufficient-qualifying-runs 25\/200/],
    // One run repeated 200 times is one comparison.
    [withRows(comparisons.map(() => comparisons[0])), /invalid-comparison/],
    [withRows([...comparisons, [900, sha(900), 1]]), /false-negative-detected/],
    [withRows([...comparisons, [900, 'short', 0]]), /invalid-comparison/],
    [withRows(undefined), /comparisons-missing/],
    [
      { ...clean, selection: { ...clean.selection, source: 'c'.repeat(64) } },
      /selector-changed-since-report/,
    ],
    [
      {
        ...clean,
        collectionSeconds: { main: [31, 31, 31, 31, 31], pullRequest: Array(5).fill(15) },
      },
      /collection-cost-above-2x/,
    ],
    [{ ...clean, collectionSeconds: undefined }, /collection-cost-missing/],
    [{ ...clean, corrections: [{ sha: sha(1), test: 'a.test.ts' }] }, /invalid-correction/],
  ];
  for (const [record, reason] of refused) {
    const result = evaluate(record);
    assert.equal(result.selection, false, String(reason));
    assert.equal(result.reuse, false, String(reason));
    assert.match(result.reason, reason);
  }
  assert.equal(evaluateQualification(null, DIGESTS).reason, 'qualification-missing');
});

test('200 clean comparisons permit selection, and reuse needs its own measured comparisons', () => {
  const clean = qualificationRecord();
  assert.deepEqual([evaluate(clean).selection, evaluate(clean).reuse], [true, true]);
  // The pilot proposed no reuse in any hosted run, so such rows must not qualify reuse.
  const idle = clean.reuse.comparisons.map(([run, head, missed]) => [run, head, missed, 0]);
  for (const reuse of [
    undefined,
    { ...clean.reuse, comparisons: idle },
    { ...clean.reuse, comparisons: clean.reuse.comparisons.slice(1) },
    { ...clean.reuse, source: 'c'.repeat(64) },
  ]) {
    const result = evaluate({ ...clean, reuse });
    assert.deepEqual([result.selection, result.reuse], [true, false]);
  }
});

test('editing any selector or reuse source invalidates the comparisons it made', () => {
  const root = mkdtempSync(join(tmpdir(), 'mobile-selection-versions-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    for (const path of [...SELECTOR_SOURCES, ...REUSE_SOURCES]) write(path, 'same');
    const { selection, reuse } = currentVersions(root);
    const clean = qualificationRecord();
    const record = {
      ...clean,
      selection: { ...clean.selection, source: selection },
      reuse: { ...clean.reuse, source: reuse },
    };
    assert.equal(readQualification(root).reason, 'qualification-missing');
    write(QUALIFICATION_PATH, JSON.stringify(record));
    const permitted = () => {
      const result = readQualification(root);
      return [result.selection, result.reuse];
    };
    assert.deepEqual(permitted(), [true, true]);
    for (const path of new Set([...SELECTOR_SOURCES, ...REUSE_SOURCES])) {
      write(path, 'edited');
      assert.deepEqual(permitted(), [!SELECTOR_SOURCES.includes(path), false], path);
      write(path, 'same');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  // The selector's change classification, reader discovery and version code all decide a selection.
  for (const name of ['change-inputs', 'direct-reader-discovery', 'selector-version'])
    assert.ok(SELECTOR_SOURCES.includes(`scripts/ci/mobile-${name}.mjs`), name);
});

test('only comparisons that recorded the current versions are counted', () => {
  const compared = (selectorVersion, ...falseNegatives) => ({ selectorVersion, falseNegatives });
  const reused = (reuseVersion, proposedCount, ...missed) => ({
    reuseVersion,
    proposedCount,
    missed,
  });
  const [current, other] = [DIGESTS.selection, 'c'.repeat(64)];
  const runs = [
    { selection: [compared(current)], reuse: [reused(DIGESTS.reuse, 5)] },
    // Records of the first selector carry no version, and their misses describe that selector.
    { selection: [compared(undefined, 'a.test.ts')], reuse: [reused(undefined, 5, 'a.test.ts')] },
    { selection: [compared(other)], reuse: [reused(other, 5)] },
    { selection: [], reuse: [] },
    // A rerun counts once and keeps the miss of its first attempt.
    { selection: [compared(current, 'b.test.ts'), compared(current)], reuse: [] },
    { selection: [compared(current)], reuse: [reused(DIGESTS.reuse, 0)] },
  ].map((run, index) => ({ id: index + 1, head: sha(index + 1), main: false, ...run }));
  const { selection, reuse, excluded } = countComparisons(runs, DIGESTS);
  assert.deepEqual(selection, {
    source: current,
    comparisons: [
      [1, sha(1), 0],
      [5, sha(5), 1],
      [6, sha(6), 0],
    ],
  });
  assert.deepEqual(reuse, { source: DIGESTS.reuse, comparisons: [[1, sha(1), 0, 5]] });
  assert.deepEqual(excluded, { 'another-selector': 2, incomplete: 1 });
});

test('the collection cost never mixes runs with another number of shards', () => {
  const job = (id, conclusion = 'success') => [
    `mobile_shard_${id} / mobile-${id}`,
    conclusion,
    '2026-12-23T00:00:00Z',
    '2026-12-23T00:01:00Z',
  ];
  const complete = [1, 2, 3, 4, 5].map((id) => job(id));
  assert.equal(completeRunSeconds(complete), 300);
  // Earlier runs had three shards; a partial, failed or repeated shard is not a complete run.
  for (const jobs of [
    complete.slice(0, 3),
    complete.slice(0, 4),
    [...complete.slice(0, 4), job(5, 'skipped')],
    [...complete.slice(0, 4), job(5, 'failure')],
    [...complete.slice(0, 4), job(1)],
    [...complete, job(1)],
    [],
  ])
    assert.equal(completeRunSeconds(jobs), null);
});

test('a comparison of three results out of five shards never joins the sample', () => {
  const shard = (id) => ({ complete: true, passedTests: [`${id}.test.ts`], failedTests: [] });
  const shadowPlan = {
    complete: true,
    selectedTests: [],
    totalTests: 5,
    selectorVersion: DIGESTS.selection,
  };
  const compare = (ids) =>
    compareShadowWithAuthoritative({
      shadowPlan,
      authoritativeResult: mergeAuthoritativeShardResults(ids.map(shard), MOBILE_SHARD_COUNT),
      headSha: sha(1),
    });
  const count = (comparison) =>
    countComparisons(
      [
        {
          id: 1,
          head: sha(1),
          main: false,
          seconds: null,
          selection: [comparison].filter((value) => value.comparisonStatus === 'completed'),
          reuse: [],
        },
      ],
      DIGESTS,
    ).selection.comparisons.length;
  assert.equal(count(compare([1, 2, 3, 4, 5])), 1);
  for (const ids of [[1, 2, 3], [1, 2, 3, 4], []]) {
    assert.equal(compare(ids).qualifying, false);
    assert.equal(count(compare(ids)), 0);
  }
});
