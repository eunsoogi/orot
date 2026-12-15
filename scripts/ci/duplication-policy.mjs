import { extname } from 'node:path';
import { isJestTestOnlyPath, SOURCE_EXTENSIONS } from './runtime-test-paths.mjs';

// Support takes priority even when a helper has a test suffix or fixture name.
// The same classification drives scanning, threshold selection and allowances.
export function sourceKind(path) {
  if (
    SOURCE_EXTENSIONS.has(extname(path)) &&
    (path.startsWith('apps/mobile/test-support/') ||
      /^apps\/mobile\/src\/(?:.*\/)?testSupport\//.test(path))
  )
    return 'support';
  if (
    /\.(?:[cm]?ts|tsx)$/.test(path) &&
    (isJestTestOnlyPath(path) ||
      /^(?:apps\/mobile\/src|packages)\/(?:.*\/)?(?:tests?|Tests)\//.test(path))
  )
    return 'test';
  return 'product';
}

export function isTestPair(first, second) {
  const kinds = [sourceKind(first), sourceKind(second)];
  return !kinds.includes('support') && kinds.includes('test');
}

const span = ({ start, end }) => end - start + 1;

// Keep both spans in path order. A line shift above a block costs nothing,
// while reflowing only the second copy cannot hide extra duplicated lines.
function usage({ firstFile, secondFile, fingerprint }) {
  const [left, right] = [firstFile, secondFile].sort((a, b) =>
    a.name === b.name ? span(a) - span(b) : a.name < b.name ? -1 : 1,
  );
  const paths = `- \`${left.name}\` \`${right.name}\``;
  if (isTestPair(left.name, right.name))
    return { key: paths, count: 1, left: span(left), right: span(right) };
  return { key: `${paths} \`${fingerprint}\``, count: 1, left: 0, right: 0 };
}

function render({ key, count, left, right }) {
  return left ? `${key} \`test:${count}:${left}:${right}\`` : key;
}

export function baselineEntry(pair) {
  return render(usage(pair));
}

// One test row per unordered pair of paths, including both line totals. Exact
// token matches retain a row per occurrence even when the fingerprints agree.
export function baselineRows(pairs) {
  const exact = [];
  const tests = new Map();
  for (const pair of pairs) {
    const item = usage(pair);
    if (!item.left) exact.push(item.key);
    else if (!tests.has(item.key)) tests.set(item.key, item);
    else {
      const total = tests.get(item.key);
      total.count++;
      total.left += item.left;
      total.right += item.right;
    }
  }
  return [...exact, ...Array.from(tests.values(), render)].sort();
}

// Exact entries spend one occurrence of a fingerprint. Test entries share
// counts and line totals only with other occurrences at these same two paths.
function allowance(entry) {
  const match = entry.match(
    /^(- `([^`]+)` `([^`]+)`) `(?:[a-f0-9]{64}|test:([1-9]\d*):([1-9]\d*):([1-9]\d*))`$/,
  );
  if (match) {
    const [, key, first, second, count, left, right] = match;
    if (first <= second && isTestPair(first, second) === Boolean(count)) {
      if (!count) return { key: entry, count: 1, left: 0, right: 0 };
      if ([+count, +left, +right].every(Number.isSafeInteger))
        return { key, count: +count, left: +left, right: +right };
    }
  }
  throw new Error(`Invalid duplication baseline entry: ${entry}`);
}

export function baselineEntries(source) {
  const entries = source.split(/\r?\n/).filter((line) => line && !line.startsWith('# '));
  const tests = new Set();
  for (const entry of entries) {
    const { key, left } = allowance(entry);
    if (!left) continue;
    if (tests.has(key)) throw new Error(`Baseline addition or replacement: ${entry}`);
    tests.add(key);
  }
  return entries;
}

// Consume allowances one at a time. A second occurrence of an existing pair
// must not inherit its first occurrence's permission, even within a single file.
function excess(items, allowed, measure) {
  const remaining = new Map();
  for (const entry of allowed) {
    const limit = allowance(entry);
    if (remaining.has(limit.key)) remaining.get(limit.key).count++;
    else remaining.set(limit.key, limit);
  }
  return items.filter((item) => {
    const { key, count, left, right } = measure(item);
    const limit = remaining.get(key);
    if (!limit) return true;
    limit.count -= count;
    limit.left -= left;
    limit.right -= right;
    return limit.count < 0 || limit.left < 0 || limit.right < 0;
  });
}

export function evaluatePairs({ duplicates, changed, all, baseline, previous }) {
  const touched = ({ firstFile, secondFile }) =>
    changed.has(firstFile.name) || changed.has(secondFile.name);
  // The initial rollout has no policy on the base branch. Only detected pairs
  // whose two paths are unchanged since that commit can seed the first list.
  const approved = previous ?? baselineRows(duplicates.filter((pair) => !touched(pair)));
  const additions = excess(baseline, approved, allowance);
  const scoped = all ? duplicates : duplicates.filter(touched);
  const violations = excess(scoped, baseline, usage);
  const describe = ({ name, start, end }) => `${name}:${start}-${end}`;
  return {
    locations: scoped.map(({ firstFile, secondFile }) =>
      [firstFile, secondFile].map(({ name, start, end }) => ({ path: name, start, end })),
    ),
    problems: [
      ...additions.map((entry) => `Baseline addition or replacement: ${entry}`),
      ...violations.map(
        ({ firstFile, secondFile }) =>
          `New duplicate: ${describe(firstFile)} and ${describe(secondFile)}`,
      ),
    ],
  };
}
