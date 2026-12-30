/** Path of the checked-in list, shared by the check, the update and the size measure. */
export const LIST_PATH = 'docs/user-features.md';
const NONE = 'none';
/** Screen name of the recorder for a part that a test showed without its route or sheet. */
const ANY_SCREEN = 'any screen';
const TABLES = [
  { kind: 'screens', header: 'Screen' },
  { kind: 'actions', header: 'Action' },
  { kind: 'texts', header: 'Text key' },
];

/** Read each table as a map from the item to the test that shows it, or null when none does. */
export function parseList(source) {
  const list = {};
  let table = null;
  for (const line of source.split('\n')) {
    const header = /^\| (\w[\w ]*) \| Shown by \|$/.exec(line)?.[1];
    if (header) {
      table = TABLES.find((entry) => entry.header === header);
      if (!table || list[table.kind])
        throw new Error(`Unknown or repeated table in ${LIST_PATH}: ${header}`);
      list[table.kind] = new Map();
    } else if (line.startsWith('| `')) {
      const row = /^\| `([^`]+)` \| (?:`([^`]+)`|none) \|$/.exec(line);
      if (!table || !row) throw new Error(`Invalid row in ${LIST_PATH}: ${line}`);
      const items = list[table.kind];
      if (items.has(row[1])) throw new Error(`Repeated row in ${LIST_PATH}: ${line}`);
      items.set(row[1], row[2] ?? null);
    }
  }
  for (const { kind } of TABLES)
    if (!list[kind]?.size) throw new Error(`${LIST_PATH} has no ${kind}`);
  return list;
}

export function renderList(source, list) {
  let text = source;
  for (const { kind, header } of TABLES) {
    const start = text.indexOf(`| ${header} | Shown by |`);
    if (start < 0) throw new Error(`${LIST_PATH} has no table for ${kind}`);
    const end = text.indexOf('\n\n', start);
    const rows = [...list[kind]]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([item, test]) => `| \`${item}\` | ${test ? `\`${test}\`` : NONE} |`);
    const table = [`| ${header} | Shown by |`, '| --- | --- |', ...rows].join('\n');
    text = `${text.slice(0, start)}${table}${end < 0 ? '\n' : text.slice(end)}`;
  }
  return text;
}

/** The same action with no regard to the screen. */
const anywhere = (action) => ANY_SCREEN + action.slice(action.indexOf(' › '));

/**
 * Merge the records of one run. A file that ran twice, as in a retry, counts once. Tests also invent
 * routes of their own, so an action keeps its screen only when that is one of the given screens.
 */
export function indexRecords(records, screens) {
  const namesOf = {
    screens: (item) => (screens.has(item) ? [item] : []),
    // An action on a screen also proves the action itself.
    actions: (item) =>
      screens.has(item.split(' › ')[0]) ? [item, anywhere(item)] : [anywhere(item)],
    texts: (item) => [item],
  };
  const evidence = { ran: new Set(), screens: new Map(), actions: new Map(), texts: new Map() };
  const breadth = new Map();
  for (const record of records) {
    evidence.ran.add(record.testFile);
    for (const { kind } of TABLES)
      for (const item of record[kind])
        for (const name of namesOf[kind](item)) {
          if (!evidence[kind].has(name)) evidence[kind].set(name, new Set());
          evidence[kind].get(name).add(record.testFile);
        }
    const size = record.screens.length + record.actions.length + record.texts.length;
    breadth.set(record.testFile, Math.max(size, breadth.get(record.testFile) ?? 0));
  }
  // The test that shows the least besides the item is the one written for it.
  evidence.best = (kind, item) =>
    [...(evidence[kind].get(item) ?? [])].sort(
      (a, b) => breadth.get(a) - breadth.get(b) || (a < b ? -1 : 1),
    )[0] ?? null;
  return evidence;
}

/** Compare the list with what the source declares; this needs no test run. */
export function sourceProblems(list, source, exists) {
  const problems = [];
  const compare = (kind, declared, listed) => {
    for (const item of declared)
      if (!listed.includes(item)) problems.push(`${kind}: ${item} is missing from the list`);
    for (const item of listed)
      if (!declared.includes(item)) problems.push(`${kind}: ${item} is listed but was removed`);
  };
  compare('screens', source.screens, [...list.screens.keys()]);
  compare('texts', source.texts, [...list.texts.keys()]);
  for (const { kind } of TABLES)
    for (const [item, test] of list[kind])
      if (test && !exists(test)) problems.push(`${kind}: ${item} names a missing test, ${test}`);
  return problems;
}

/** Actions without a screen that need no row, because a row names their screen. */
const placedActions = (actions) =>
  new Set(actions.filter((item) => item !== anywhere(item)).map(anywhere));

/** The items that a change of the list drops, as `removed`, or leaves without a test, as `none`. */
export function listEdits(before, after) {
  const edits = new Map();
  if (!before || !after) return edits;
  const placed = placedActions([...after.actions.keys()]);
  for (const { kind } of TABLES)
    for (const [item, test] of before[kind]) {
      const isListed = after[kind].has(item);
      if (!isListed && !(kind === 'actions' && placed.has(item)))
        edits.set(`${kind}: ${item}`, 'removed');
      else if (isListed && test && !after[kind].get(item)) edits.set(`${kind}: ${item}`, 'none');
    }
  return edits;
}

/**
 * Compare the list with a test run. A selected run leaves out unaffected tests, so an item is lost
 * only when its own test ran and neither that test nor any other test of the run showed it.
 */
export function evidenceFindings(list, evidence) {
  const lost = [];
  const news = [];
  const placed = placedActions([...list.actions.keys(), ...evidence.actions.keys()]);
  for (const { kind } of TABLES) {
    for (const [item, test] of list[kind]) {
      const shown = evidence[kind].has(item);
      if (test && evidence.ran.has(test) && !shown)
        lost.push(`${kind}: no test shows ${item} any more; ${test} did`);
      if (!test && shown) news.push(`${kind}: ${evidence.best(kind, item)} now shows ${item}`);
    }
    for (const item of evidence[kind].keys())
      if (!list[kind].has(item) && !placed.has(item)) news.push(`${kind}: ${item} is not listed`);
  }
  return { lost, news };
}

/** Keep every reference that still holds and choose a test for each other item. */
export function updateList(list, source, evidence, exists) {
  const choose = (kind, item) => {
    const test = list[kind].get(item);
    const holds = test && exists(test) && !evidence.ran.has(test);
    if (holds || evidence[kind].get(item)?.has(test)) return test;
    return evidence.best(kind, item);
  };
  const next = {};
  for (const kind of ['screens', 'texts'])
    next[kind] = new Map(source[kind].map((item) => [item, choose(kind, item)]));
  const actions = [...new Set([...list.actions.keys(), ...evidence.actions.keys()])]
    .map((item) => [item, choose('actions', item)])
    .filter(([, test]) => test);
  const placed = placedActions(actions.map(([item]) => item));
  next.actions = new Map(actions.filter(([item]) => !placed.has(item)));
  return next;
}

/**
 * Build a function that names an action by the identifier in product code. A row identifier such as
 * `meal-row-${id}` becomes `#meal-row-*`, because its ending belongs to one record. The function
 * returns null for an identifier that only a test uses: its stand-ins are not features.
 */
export function createActionResolver(source) {
  const literals = new Set([...source.matchAll(/(['"])([\w:.-]+)\1/g)].map(([, , id]) => id));
  const templates = [...source.matchAll(/`([\w.-]{3,}[-_.:])\$\{[^`]*`/g)]
    .map(([template, start]) => {
      const end = /\}([\w:.-]*)`$/.exec(template)?.[1] ?? '';
      return { start, end, name: `#${start}*${end}` };
    })
    .sort((a, b) => b.start.length + b.end.length - (a.start.length + a.end.length));
  const endings = new Set([...source.matchAll(/`\$\{[^`{}]+\}(-[\w-]+)`/g)].map(([, end]) => end));
  // A single word is also ordinary text of the source, so it must be written as an identifier there.
  const isWritten = (id) =>
    /\W/.test(id)
      ? literals.has(id)
      : ['="', ": '"].some((use) => source.includes(`estID${use}${id}`));
  // A shared row adds its own ending to the identifier that a screen gives it.
  const isExtended = (id) =>
    [...endings].some((end) => {
      const given = id.endsWith(end) ? id.slice(0, -end.length) : '';
      return given.includes('-') && isWritten(given);
    });
  const resolveId = (id) => {
    if (isWritten(id) || isExtended(id) || source.includes(`}${id}\``)) return `#${id}`;
    // The recorder already drops an ending that holds digits.
    const matches = ({ start, end }) =>
      (id.startsWith(start) && id.endsWith(end)) || (!end && start.slice(0, -1) === id);
    // Some code joins the name to a record key with a plus sign.
    return templates.find(matches)?.name ?? (source.includes(`${id}-' +`) ? `#${id}-*` : null);
  };
  const resolved = new Map();
  return (action) => {
    const id = /^.+? › \w+ › #(.+)$/.exec(action)?.[1];
    if (!id) return action;
    if (!resolved.has(id)) resolved.set(id, resolveId(id));
    return resolved.get(id) && action.slice(0, -id.length - 1) + resolved.get(id);
  };
}
