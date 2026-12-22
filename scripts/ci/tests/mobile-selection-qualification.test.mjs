import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  evaluateQualification,
  QUALIFICATION_PATH,
  readQualification,
  REUSE_SOURCES,
  SELECTION_SOURCES,
  sourceDigest,
} from '../mobile-selection-qualification.mjs';
import { DIGESTS, qualificationRecord, sha } from './mobile-selection-fixtures.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const evaluate = (record) =>
  evaluateQualification(typeof record === 'string' ? record : JSON.stringify(record), DIGESTS);

test('selection stays off while this repository tracks no qualifying report', () => {
  if (existsSync(`${root}/${QUALIFICATION_PATH}`)) return;
  assert.deepEqual(readQualification(root), {
    selection: false,
    reuse: false,
    reason: 'qualification-missing',
  });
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

test('editing any selector or input source invalidates the comparisons it made', () => {
  for (const sources of [SELECTION_SOURCES, REUSE_SOURCES])
    for (const edited of sources)
      assert.notEqual(
        sourceDigest(sources, () => 'same'),
        sourceDigest(sources, (path) => (path === edited ? 'edited' : 'same')),
        edited,
      );
});
