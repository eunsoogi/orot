import assert from 'node:assert/strict';
import test from 'node:test';
import {
  baselineEntries,
  baselineEntry,
  baselineRows,
  evaluatePairs,
} from '../duplication-policy.mjs';

const product = 'packages/domain/src/record.ts';
const feature = 'apps/mobile/src/screen/testSupport/example.test.tsx';
const shared = 'apps/mobile/test-support/mock.ts';
const mobile = 'apps/mobile/src/screen/record.test.tsx';
const pkg = 'packages/domain/__tests__/example.ts';

// Deliberately use asymmetric lengths and unrelated offsets so a check using
// only one range, or associating a span with encounter order, cannot pass.
function pair(a, b, left = 30, right = 31, token = 'a') {
  return {
    firstFile: { name: a, start: 11, end: left + 10 },
    secondFile: { name: b, start: 101, end: right + 100 },
    fingerprint: token.repeat(64),
  };
}

function compare(existing, duplicates, changes = {}) {
  const previous = baselineRows(existing);
  return evaluatePairs({
    duplicates,
    previous,
    baseline: previous,
    changed: new Set(),
    all: true,
    ...changes,
  }).problems;
}

test('product and support allowances keep exact token identity and occurrence count', () => {
  for (const [a, b] of [
    [product, product],
    [product, shared],
    [shared, mobile],
    [feature, shared],
    [pkg, feature],
  ]) {
    const original = pair(a, b);
    const reversed = pair(b, a, 31, 30);
    assert.equal(baselineEntry(original), baselineEntry(reversed));
    assert.deepEqual(compare([original], [reversed]), []);
    assert.match(compare([original], [pair(a, b, 30, 31, 'b')])[0], /New duplicate:/);
    assert.match(compare([original], [original, reversed])[0], /New duplicate:/);
    assert.throws(
      () => baselineEntries(baselineEntry(original).replace(original.fingerprint, 'test:1:30:31')),
      /Invalid/,
    );
  }
});

test('a test pair may change tokens or shrink, but neither side may grow', () => {
  for (const other of [product, pkg, mobile]) {
    const original = pair(mobile, other);
    const edited = pair(other, mobile, 31, 30, 'b');
    assert.equal(baselineEntry(edited), baselineEntry(original));
    assert.deepEqual(compare([original], [edited]), []);
    assert.deepEqual(compare([original], [pair(mobile, other, 30, 30, 'b')]), []);
    for (const larger of [pair(mobile, other, 31, 31), pair(other, mobile, 32, 30)])
      assert.match(compare([original], [larger])[0], /New duplicate:/);
  }
});

test('test allowances stay local to two paths, with no cap on total test size', () => {
  const existing = [pair(mobile, pkg, 60, 60), pair(mobile, pkg, 30, 30)];
  const sameTotals = [pair(mobile, pkg, 44, 46), pair(pkg, mobile, 44, 46)];
  assert.deepEqual(baselineRows(existing), [`- \`${mobile}\` \`${pkg}\` \`test:2:90:90\``]);
  assert.deepEqual(compare(existing, sameTotals), []);
  assert.match(
    compare(existing, [pair(mobile, pkg, 30, 30), pair(mobile, product, 30, 30)])[0],
    /New duplicate:/,
  );
  const two = Array.from({ length: 2 }, () => pair(mobile, pkg, 30, 30));
  assert.match(compare([existing[0]], two)[0], /New duplicate:/);
  const large = Array.from({ length: 500 }, (_, i) =>
    pair(mobile, `packages/p${i}/value.test.ts`, 200, 210),
  );
  assert.deepEqual(compare(large, large), []);
});

test('the shared list can shrink, but cannot gain entries, paths or lines after rollout', () => {
  const current = pair(mobile, pkg, 35, 36);
  const exact = pair(feature, pkg);
  const existing = [current, exact];
  const edits = (pairs) => compare(existing, [], { baseline: baselineRows(pairs) });
  assert.deepEqual(edits([]), []);
  assert.deepEqual(edits([pair(mobile, pkg, 30, 35)]), []);
  for (const next of [
    [current, current],
    [exact, exact],
    [pair(mobile, pkg, 35, 37)],
    [pair(mobile, pkg, 36, 35)],
    [pair(mobile, product)],
    [pair(feature, pkg, 30, 31, 'b')],
  ])
    assert.match(edits(next)[0], /Baseline addition or replacement/);
});

test('a new test copy cannot bootstrap its own allowance even when the other side is unchanged', () => {
  const copy = pair(mobile, pkg);
  for (const file of [mobile, pkg]) {
    const problems = compare([copy], [copy], {
      changed: new Set([file]),
      previous: undefined,
      all: false,
    });
    assert.match(problems[0], /Baseline addition or replacement/);
  }
});
