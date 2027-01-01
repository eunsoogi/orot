import { createRequire } from 'node:module';
import { GIVEN } from './user-feature-source.mjs';

const { maskIdentifier } = createRequire(import.meta.url)('../jest/user-feature-identifier.cjs');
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
const actionName = (action) => action.split(' › ').at(-1);
const sourceNamed = (action) => /^<[^>]+>/.test(actionName(action));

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
  evidence.unnamed = new Map();
  const breadth = new Map();
  for (const record of records) {
    evidence.ran.add(record.testFile);
    for (const action of record.unnamed ?? []) evidence.unnamed.set(action, record.testFile);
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
  const problems = (source.unreadable ?? []).map(
    (use) => `source: ${use} is written in a way that the feature list cannot read`,
  );
  const compare = (kind, declared, listed) => {
    for (const item of declared)
      if (!listed.includes(item)) problems.push(`${kind}: ${item} is missing from the list`);
    for (const item of listed)
      if (!declared.includes(item)) problems.push(`${kind}: ${item} is listed but was removed`);
  };
  compare('screens', source.screens, [...list.screens.keys()]);
  compare('texts', source.texts, [...list.texts.keys()]);
  if (source.controls) {
    const named = [...list.actions.keys()].filter(sourceNamed);
    const listed = new Set(named.map(actionName));
    for (const name of source.dataControls)
      if (!listed.has(name)) problems.push(`actions: ${name} is missing from the list`);
    for (const action of named)
      if (!source.controls.has(actionName(action)))
        problems.push(`actions: ${action} is listed but was removed`);
  }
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
  const named = new Set([...after.actions.keys()].filter(sourceNamed).map(actionName));
  for (const { kind } of TABLES)
    for (const [item, test] of before[kind]) {
      const isListed = after[kind].has(item);
      const stillNamed =
        kind === 'actions' &&
        (placed.has(item) || (!test && sourceNamed(item) && named.has(actionName(item))));
      if (!isListed && !stillNamed) edits.set(`${kind}: ${item}`, 'removed');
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
  for (const [action, test] of evidence.unnamed)
    lost.push(`actions: ${action} is shown by ${test}, but nothing in the source explains it`);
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
  if (source.controls) {
    // Action roles and screens come from rendering. Keep a source-only row until that control is shown.
    const current = actions.filter(
      ([item]) => !sourceNamed(item) || source.controls.has(actionName(item)),
    );
    const named = new Set(current.map(([item]) => actionName(item)));
    for (const name of source.dataControls)
      if (!named.has(name)) current.push([`${ANY_SCREEN} › control › ${name}`, null]);
    actions.splice(0, actions.length, ...current);
  } else {
    // A run without source still carries unobserved controls forward in its suggested list.
    const named = new Set(actions.map(([item]) => actionName(item)));
    for (const [item, test] of list.actions)
      if (!test && sourceNamed(item) && !named.has(actionName(item))) actions.push([item, null]);
  }
  const placed = placedActions(actions.map(([item]) => item));
  next.actions = new Map(actions.filter(([item]) => !placed.has(item)));
  return next;
}

/** A form of an identifier as a pattern. A given identifier is read back, because it names the row. */
function patternOf(form) {
  const escaped = (text) => maskIdentifier(text).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp(
    `^${form.map((part) => (typeof part === 'string' ? escaped(part) : '(.+)')).join('')}$`,
  );
}

/** Build a function that finds the name of a recorded identifier in what the source can write. */
function identifierNamer({ forms, names }) {
  const words = new Set(names);
  for (const form of forms) if (form.length === 1 && form[0] !== GIVEN) words.add(form[0]);
  const exact = new Map();
  for (const word of words) {
    const seen = maskIdentifier(word);
    exact.set(seen, exact.has(seen) ? seen : word);
  }
  const patterns = forms
    .filter((form) => form.length > 1)
    .map((form) => ({ form, pattern: patternOf(form) }));
  const size = (name) => name.replace(/\*/g, '').length;
  const found = new Map();
  const nameOf = (id) => {
    if (exact.has(id)) return exact.get(id);
    let best = null;
    // The name with the most text tells apart the most controls.
    for (const { form, pattern } of patterns) {
      const values = pattern.exec(id)?.slice(1);
      const name = values && fill(form, values);
      if (name && (!best || size(name) > size(best))) best = name;
    }
    return best;
  };
  const fill = (form, values) => {
    let isKnown = true;
    const parts = form.map((part, at) => {
      if (typeof part === 'string') return part;
      const value = values.shift();
      if (part === GIVEN) {
        const name = resolve(value);
        if (!name) isKnown = false;
        return name;
      }
      // Without a text before it, the value is the name of the row when the source writes it.
      return at === 0 && exact.has(value) ? exact.get(value) : '*';
    });
    return isKnown && parts.join('');
  };
  function resolve(id) {
    if (!found.has(id)) found.set(id, nameOf(id));
    return found.get(id);
  }
  // Values that follow each other are one value, because either can hold the text between them.
  return (id) => resolve(id)?.replace(/\*(?:[-_.:]?\*)+/g, '*') ?? null;
}

/**
 * Build a function that names an action by the identifier in product code. A row identifier such as
 * `meal-row-${id}` becomes `#meal-row-*`, because its ending belongs to one record. The function
 * returns null for an identifier that only a test writes: its stand-ins are not features. It returns
 * undefined for one that neither explains, so that no control of the app is left out unnoticed.
 */
export function createActionResolver(product, tests = { forms: [], names: [] }) {
  const ofProduct = identifierNamer(product);
  const ofAny = identifierNamer({
    forms: [...product.forms, ...tests.forms],
    names: [...product.names, ...tests.names],
  });
  return (action) => {
    const id = /^.+? › \w+ › #(.+)$/.exec(action)?.[1];
    if (!id) return action;
    const name = ofProduct(id);
    if (name) return `${action.slice(0, -id.length)}${name}`;
    return ofAny(id) ? null : undefined;
  };
}
