// Line numbers are evidence, not identity. A line inserted before either copy
// should not affect the permission for the exact same tokens at the same paths.
export function baselineEntry({ firstFile, secondFile, fingerprint }) {
  const [left, right] = [firstFile.name, secondFile.name].sort();
  return `- \`${left}\` \`${right}\` \`${fingerprint}\``;
}

export function baselineEntries(source) {
  const entries = source.split(/\r?\n/).filter((line) => line && !line.startsWith('# '));
  for (const entry of entries) {
    if (!/^- `[^`]+` `[^`]+` `[a-f0-9]{64}`$/.test(entry))
      throw new Error(`Invalid duplication baseline entry: ${entry}`);
  }
  return entries;
}

// Consume allowances one at a time. A second occurrence of an existing pair
// must not inherit its first occurrence's permission, even within a single file.
function excess(items, allowed, key) {
  const remaining = new Map();
  for (const entry of allowed) remaining.set(entry, (remaining.get(entry) ?? 0) + 1);
  return items.filter((item) => {
    const id = key(item);
    if (!remaining.get(id)) return true;
    remaining.set(id, remaining.get(id) - 1);
    return false;
  });
}

export function evaluatePairs({ duplicates, changed, all, baseline, previous }) {
  const touched = ({ firstFile, secondFile }) =>
    changed.has(firstFile.name) || changed.has(secondFile.name);
  // The initial rollout has no policy on the base branch. Only detected pairs
  // whose two paths are unchanged since that commit can seed the first list.
  const approved = previous ?? duplicates.filter((pair) => !touched(pair)).map(baselineEntry);
  const additions = excess(baseline, approved, (entry) => entry);
  const scoped = all ? duplicates : duplicates.filter(touched);
  const violations = excess(scoped, baseline, baselineEntry);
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
