export const BASELINE_PATH = 'docs/code-size-budgets.md';
/** Each pull request adds its own file here, so two of them never edit the same lines. */
export const CHANGES_FOLDER = 'docs/code-size-changes/';
export const UNSTATED = 'say what these lines are';
const NUMBER = '#[1-9]\\d*';
const FACT = new RegExp(`^- (Pull request|Stage): (${NUMBER})$`);
const REASON = new RegExp(`^${NUMBER}: \\S`);
const ROW = /^\| *`([^`]+)` *\| *([+-]0*[1-9]\d*|removed|none) *\| *(.*?) *\|$/;
const HEADER = /^\| *Area *\| *Lines *\| *Reason *\|$|^\|(?: *:?-+:? *\|){3}$/;

/** Only these files are records; any other file in the folder counts as documentation. */
export const isRecord = (path) =>
  path.startsWith(CHANGES_FOLDER) && /^[a-z0-9-]+\.md$/.test(path.slice(CHANGES_FOLDER.length));

const signed = (lines) => (lines > 0 ? `+${lines}` : String(lines));
export const total = (areas) => [...areas.values()].reduce((sum, lines) => sum + lines, 0);

/** The first measured size of every area. The table never changes after it is merged. */
export function parseBaseline(source) {
  const rows = source.split('\n').filter((line) => line.startsWith('| `'));
  const baseline = new Map();
  for (const line of rows) {
    const [, area, lines] = /^\| `([^`]+)` \| +(\d+) \|$/.exec(line) ?? [];
    if (!area || baseline.has(area))
      throw new Error(
        `${BASELINE_PATH}: cannot read this row, or its area is listed twice: ${line}`,
      );
    baseline.set(area, Number(lines));
  }
  if (!rows.length) throw new Error(`${BASELINE_PATH} has no area`);
  return baseline;
}

/**
 * Read the record of one pull request: signed lines per area, and each item that it removes from the
 * list of user-visible features or leaves without a test. Records are not counted as code, so they
 * hold nothing else.
 */
export function parseChange(path, text) {
  const facts = {};
  const [rows, items] = [new Map(), new Map()];
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    const [, fact, number] = FACT.exec(line) ?? [];
    const [, name, change, reason] = ROW.exec(line) ?? [];
    if (fact && !facts[fact]) facts[fact] = number.slice(1);
    else if (name) {
      if (rows.has(name) || items.has(name)) throw new Error(`${path}: ${name} is listed twice`);
      if (!REASON.test(reason) || reason.includes(UNSTATED))
        throw new Error(
          `${path}: ${name} needs a reason such as "#123: checks of the consent sheet"`,
        );
      if (Number(change)) rows.set(name, { lines: Number(change), reason });
      else items.set(name, { change, reason });
    } else if (line && !HEADER.test(line) && !(index === 0 && line.startsWith('# ')))
      throw new Error(
        `${path}: line ${index + 1} is not a title, "- Pull request: #123", "- Stage: #123" or a row ` +
          `such as "| \`docs\` | +5 | #123: reason |": ${line}`,
      );
  }
  const { 'Pull request': pull, Stage: stage = null } = facts;
  if (!pull || !(rows.size + items.size))
    throw new Error(`${path}: name the pull request and at least one area or item`);
  return { path, text, pull, stage, rows, items };
}

export function renderChange(title, { pull, stage, rows, items }) {
  const lines = [
    ...[...rows].map(([area, row]) => [area, signed(row.lines), row.reason]),
    ...[...items].map(([item, { change, reason }]) => [item, change, reason]),
  ].map(([name, change, reason]) => `| \`${name}\` | ${change} | ${reason} |`);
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
    if (merged && merged.text !== change.text)
      problems.push(`${change.path}: a merged record stays as it is; add your own file`);
    return !merged;
  });
  if (own.length > 1) problems.push('one pull request adds one record of budget changes');
  const [change] = own;
  if (change && pull && change.pull !== String(pull))
    problems.push(`${change.path}: names #${change.pull}, but this is pull request #${pull}`);

  const needed = new Map(neededRows(before, after, change?.stage));
  for (const { area, size, budget, growth, beyond } of movements(before, after)) {
    const stated = change?.rows.get(area)?.lines ?? 0;
    const need = needed.get(area) ?? 0;
    // Outside a stage, lowering the budget of an area that shrank is a choice.
    const isChoice = !change?.stage && stated < 0 && growth < 0 && budget + stated >= size;
    if (stated === need || isChoice) continue;
    const facts = `this pull request changes it by ${signed(growth)} to ${size}, ${Math.max(beyond, 0)} beyond the budget of ${budget}`;
    if (need > 0 && !stated) problems.push(`${area}: ${facts}, with no stated reason`);
    else problems.push(`${area}: states ${signed(stated)}, but needs ${signed(need)}: ${facts}`);
  }
  for (const area of change?.rows.keys() ?? [])
    if (!before.areas.has(area) && !after.areas.has(area)) problems.push(`${area}: no such area`);
  if (change?.stage && total(after.areas) >= total(before.areas))
    problems.push(`a stage lowers the total, now ${total(before.areas)} to ${total(after.areas)}`);
  return { problems, change };
}

/** Require a reason for each item that leaves the list or loses its test, and for no other item. */
export function itemProblems(edits, change) {
  const unneeded = [...(change?.items.keys() ?? [])].filter((item) => !edits.has(item));
  const problems = unneeded.map((item) => `${item}: this pull request does not change it this way`);
  const missing = [...edits].flatMap(([item, edit]) => {
    if (change?.stage && edit === 'none') return [`${item}: a stage keeps a test that shows it`];
    const stated = change?.items.get(item)?.change;
    if (stated === edit) return [];
    const text = edit === 'none' ? 'no longer names a test' : 'was removed from the list';
    return [`${item}: ${text}, with no stated reason`];
  });
  return [...problems, ...missing];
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
