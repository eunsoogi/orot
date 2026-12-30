import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { completeRunSeconds, countCollectionSeconds } from '../collect-mobile-qualification.mjs';
import {
  currentVersions,
  evaluateQualification,
  QUALIFICATION_PATH,
  readQualification,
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
  const { selection } = JSON.parse(text);
  // Judge the record against its own version: a later selector change must only switch it off.
  const result = evaluateQualification(text, { selection: selection.source });
  assert.equal(result.selection, true, result.reason);
  assert.equal(Object.hasOwn(result, 'reuse'), false);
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
    assert.match(result.reason, reason);
  }
  assert.equal(evaluateQualification(null, DIGESTS).reason, 'qualification-missing');
});

test('the reviewed evidence frontier is bound to the report and survives an unqualified version', () => {
  const clean = qualificationRecord();
  const { prEvidenceAnchor } = clean;
  assert.deepEqual(evaluate(clean).prEvidenceAnchor, prEvidenceAnchor);
  for (const anchor of [
    undefined,
    { ...prEvidenceAnchor, report: 'https://github.com/eunsoogi/orot/issues/1#issuecomment-2' },
    { ...prEvidenceAnchor, selectorVersion: 'c'.repeat(64) },
    { ...prEvidenceAnchor, startedAt: 'invalid' },
    { ...prEvidenceAnchor, startedAt: '2026-02-01T00:00:00Z' },
  ]) {
    const rejected = evaluate({ ...clean, prEvidenceAnchor: anchor });
    assert.equal(rejected.selection, false);
    assert.equal(rejected.reason, 'pr-evidence-anchor-missing');
  }
  const changed = evaluateQualification(JSON.stringify(clean), {
    ...DIGESTS,
    selection: 'c'.repeat(64),
  });
  assert.equal(changed.selection, false);
  assert.deepEqual(changed.prEvidenceAnchor, prEvidenceAnchor);
  assert.equal(changed.corrections, undefined);
});

test('editing any selector source invalidates the comparisons it made', () => {
  const root = mkdtempSync(join(tmpdir(), 'mobile-selection-versions-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    for (const path of SELECTOR_SOURCES) write(path, 'same');
    const { selection } = currentVersions(root);
    const clean = qualificationRecord();
    const record = {
      ...clean,
      selection: { ...clean.selection, source: selection },
      prEvidenceAnchor: { ...clean.prEvidenceAnchor, selectorVersion: selection },
    };
    assert.equal(readQualification(root).reason, 'qualification-missing');
    write(QUALIFICATION_PATH, JSON.stringify(record));
    const permitted = () => {
      const result = readQualification(root);
      return result.selection;
    };
    assert.equal(permitted(), true);
    for (const path of new Set(SELECTOR_SOURCES)) {
      write(path, 'edited');
      assert.equal(permitted(), false, path);
      write(path, 'same');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  // The selector's change classification, reader discovery and version code all decide a selection.
  for (const name of ['change-inputs', 'direct-reader-discovery', 'selector-version'])
    assert.ok(SELECTOR_SOURCES.includes(`scripts/ci/mobile-${name}.mjs`), name);
});

test('collection cost keeps complete main and PR measurements separate', () => {
  assert.deepEqual(
    countCollectionSeconds([
      { main: true, seconds: 30 },
      { main: false, seconds: 20 },
      { main: true, seconds: null },
      { main: false, seconds: null },
    ]),
    { main: [30], pullRequest: [20] },
  );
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
  assert.equal(compare([1, 2, 3, 4, 5]).qualifying, true);
  for (const ids of [[1, 2, 3], [1, 2, 3, 4], []]) {
    assert.equal(compare(ids).qualifying, false);
  }
});

test('a historical fully qualified reuse record cannot enable a fresh earlier pass', () => {
  const record = qualificationRecord({
    reuse: {
      source: 'b'.repeat(64),
      comparisons: Array.from({ length: 200 }, (_, index) => [
        index + 1,
        (index + 1).toString(16).padStart(40, '0'),
        0,
        3,
      ]),
    },
  });
  const result = evaluateQualification(JSON.stringify(record), {
    selection: DIGESTS.selection,
    reuse: 'b'.repeat(64),
  });
  assert.equal(result.selection, true);
  assert.equal(Object.hasOwn(result, 'reuse'), false);
});
