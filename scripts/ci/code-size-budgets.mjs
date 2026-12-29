export const BASELINE_PATH = 'docs/code-size-budgets.md';
/** Each pull request adds its own file here, so two of them never edit the same lines. */
export const CHANGES_FOLDER = 'docs/code-size-changes/';
export const UNSTATED = 'say what these lines are';
const REASON = /^#\d+: \S/;

export const total = (areas) => [...areas.values()].reduce((sum, lines) => sum + lines, 0);

/** The first measured size of every area. The table never changes after it is merged. */
export function parseBaseline(source) {
  const rows = [...source.matchAll(/^\| `([^`]+)` \| +(\d+) \|$/gm)];
  const baseline = new Map(rows.map(([, area, lines]) => [area, Number(lines)]));
  if (!rows.length || baseline.size !== rows.length)
    throw new Error(`${BASELINE_PATH} has no area or lists one twice`);
  return baseline;
}

/** Read the budget changes of one pull request: signed lines per area, each with its reason. */
export function parseChange(path, source) {
  const pull = /^- Pull request: #(\d+)$/m.exec(source)?.[1];
  const stage = /^- Stage: #(\d+)$/m.exec(source)?.[1] ?? null;
  if (/^- Stage:/m.test(source) && !stage) throw new Error(`${path}: write "- Stage: #<issue>"`);
  const table = source.split('\n').filter((line) => line.startsWith('|'));
  const rows = new Map();
  for (const line of table.slice(2)) {
    const [, area, sign, digits, reason] =
      /^\| `([^`]+)` \| ([+-])(\d+) \| ([^|]+) \|$/.exec(line) ?? [];
    if (!area || !Number(digits))
      throw new Error(`${path}: write "| \`area\` | +lines | #issue: reason |", not "${line}"`);
    if (rows.has(area)) throw new Error(`${path}: ${area} is listed twice`);
    if (!REASON.test(reason) || reason.includes(UNSTATED))
      throw new Error(
        `${path}: ${area} needs a reason such as "#123: checks of the consent sheet"`,
      );
    rows.set(area, { lines: Number(sign + digits), reason });
  }
  if (!pull || !rows.size) throw new Error(`${path}: name the pull request and at least one area`);
  return { path, pull, stage, rows };
}

export function renderChange(title, { pull, stage, rows }) {
  const lines = [...rows].map(
    ([area, row]) => `| \`${area}\` | ${row.lines > 0 ? '+' : ''}${row.lines} | ${row.reason} |`,
  );
  const facts = [`- Pull request: #${pull}`, ...(stage ? [`- Stage: #${stage}`] : [])];
  const table = ['| Area | Lines | Reason |', '| --- | ---: | --- |', ...lines];
  return `# ${title}\n\n${facts.join('\n')}\n\n${table.join('\n')}\n`;
}

/** The budget of an area is its baseline plus every recorded change. */
export function budgetsOf({ baseline, changes }) {
  const budgets = new Map(baseline);
  for (const { rows } of changes)
    for (const [area, { lines }] of rows) budgets.set(area, (budgets.get(area) ?? 0) + lines);
  return budgets;
}

/**
 * Per area, compare the pull request with the commit it merges onto. `beyond` counts its own lines
 * over the budget: an area that others already pushed over keeps the size it has on the base.
 */
function movements(before, after) {
  const budgets = budgetsOf(before);
  return [...new Set([...before.areas.keys(), ...after.areas.keys()])].sort().map((area) => {
    const size = after.areas.get(area) ?? 0;
    const old = before.areas.get(area) ?? 0;
    const budget = budgets.get(area) ?? 0;
    return { area, size, budget, growth: size - old, beyond: size - Math.max(budget, old) };
  });
}

/** The rows a pull request must state. A stage also lowers each smaller area to its new size. */
export function neededRows(before, after, stage) {
  return movements(before, after).flatMap(({ area, size, budget, growth, beyond }) => {
    if (growth > 0 && (stage || beyond > 0)) return [[area, stage ? growth : beyond]];
    return stage && growth < 0 && size < budget ? [[area, size - budget]] : [];
  });
}

/** Judge only what the pull request itself did; `pull` is its number when that is known. */
export function pullRequestProblems(before, after, pull) {
  const problems = [];
  const known = new Map(before.changes.map((change) => [change.path, change]));
  const kept = new Set(after.changes.map(({ path }) => path));
  const same = (a, b) => JSON.stringify([...a]) === JSON.stringify([...b]);
  if (!same(before.baseline, after.baseline))
    problems.push(
      `${BASELINE_PATH}: the baseline stays as merged; add a file in ${CHANGES_FOLDER}`,
    );
  for (const path of known.keys())
    if (!kept.has(path)) problems.push(`${path}: a merged record stays; add your own file`);
  const own = after.changes.filter((change) => {
    const merged = known.get(change.path);
    if (merged && (!same(merged.rows, change.rows) || merged.pull !== change.pull))
      problems.push(`${change.path}: a merged record stays as it is; add your own file`);
    return !merged;
  });
  if (own.length > 1) problems.push('one pull request adds one record of budget changes');
  const [change] = own;
  if (change && pull && change.pull !== String(pull))
    problems.push(`${change.path}: names #${change.pull}, but this is pull request #${pull}`);

  for (const { area, size, budget, growth, beyond } of movements(before, after)) {
    const stated = change?.rows.get(area)?.lines ?? 0;
    const grown = Math.max(growth, 0);
    if (stated > grown)
      problems.push(`${area}: raised by ${stated}, but this pull request adds ${grown} lines`);
    else if (growth > 0 && beyond > Math.max(stated, 0))
      problems.push(
        `${area}: this pull request adds ${growth} lines, ${beyond} beyond the budget of ${budget}, ` +
          `with ${stated > 0 ? `a reason for only ${stated}` : 'no stated reason'}`,
      );
    else if (change?.stage && growth > 0 && stated <= 0)
      problems.push(`${area}: a stage states the moved code of every area that grows (+${growth})`);
    if (stated < 0 && growth >= 0) problems.push(`${area}: lowered, but the area did not shrink`);
    // Lines that others added since may leave the size above the lowered budget; that is no failure.
    if (change?.stage && growth < 0 && budget + stated > size && budget > size)
      problems.push(`${area}: lower the budget of ${budget} to the new size ${size}`);
    if (budget + stated < 0) problems.push(`${area}: lowered below zero`);
  }
  for (const area of change?.rows.keys() ?? [])
    if (!before.areas.has(area) && !after.areas.has(area)) problems.push(`${area}: no such area`);
  if (change?.stage && total(after.areas) >= total(before.areas))
    problems.push(`a stage lowers the total, now ${total(before.areas)} to ${total(after.areas)}`);
  return { problems, change };
}

/** The size report: the areas, the four totals of the record, and every stated raise. */
export function reportLines({ areas, baseline, changes }) {
  const row = (lines, text) => `${String(lines).padStart(9)}  ${text}`;
  const rows = changes.flatMap(({ pull, rows: stated }) =>
    [...stated].map(([area, entry]) => ({ area, pull, ...entry })),
  );
  const sum = (sign) => rows.reduce((lines, entry) => lines + Math.max(sign * entry.lines, 0), 0);
  const budgets = budgetsOf({ baseline, changes });
  const above = [...areas].reduce(
    (lines, [area, size]) => lines + Math.max(size - (budgets.get(area) ?? 0), 0),
    0,
  );
  return [
    ...[...areas].map(([area, lines]) => row(lines, area)),
    '',
    row(total(baseline), 'baseline total'),
    row(total(areas), `current total in ${areas.size} areas`),
    row(sum(-1), 'lines by which budgets were lowered'),
    row(sum(1), 'lines added by stated raises'),
    row(above, 'lines above a budget that no record states'),
    ...rows
      .filter(({ lines }) => lines > 0)
      .map(({ lines, area, pull, reason }) => row(`+${lines}`, `${area}, PR #${pull}, ${reason}`)),
  ];
}
