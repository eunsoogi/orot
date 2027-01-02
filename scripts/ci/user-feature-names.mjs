import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { checkoutFiles } from './repository-files.mjs';
import { createControlNamer, nameControls } from './user-feature-control-names.mjs';
import { DATA, GIVEN, IDENTIFIER, readAppSource } from './user-feature-source.mjs';

// Gives the actions in the records of a test run the names that the feature list uses.

const { maskIdentifier } = createRequire(import.meta.url)('../jest/user-feature-identifier.cjs');

const isProduct = (path) =>
  /^apps\/mobile\/(?:App\.tsx$|src\/)/.test(path) &&
  !/\/(?:__tests__|testSupport)\/|\.test\./.test(path);
const readFiles = (root, isWanted) => {
  const files = checkoutFiles(root);
  return [...files.paths]
    .filter((path) => /^apps\/mobile\/.*\.tsx?$/.test(path) && isWanted(path))
    .map((path) => ({ path, text: files.readFile(path) }));
};
/** What the app declares, with every use that the list cannot name as `unreadable`. */
export function productSource(root) {
  const source = readAppSource(readFiles(root, isProduct));
  const { names, isFixed, unreadable } = nameControls(source.elements);
  const controls = new Set(names.values());
  const dataControls = new Set(
    [...names].filter(([element]) => !isFixed(element)).map(([, name]) => name),
  );
  return { ...source, controls, dataControls, unreadable: [...source.unreadable, ...unreadable] };
}
/** What tests write themselves, to tell their stand-ins from controls of the app. */
const testSource = (root, { handed }) =>
  readAppSource(
    readFiles(root, (path) => !isProduct(path)).filter(
      ({ text }) => IDENTIFIER.test(text) || /\bon[A-Z]\w*[=:]/.test(text),
    ),
    { strict: true, handed },
  );

/** Give the recorded actions the names that the list uses, and keep those that have none. */
function nameActions({ owned = [], ...record }, resolveAction, nameControl) {
  const unnamed = record.actions.filter((action) => resolveAction(action) === undefined);
  const names = record.actions.map(resolveAction);
  for (const [action, owners] of owned) {
    const name = nameControl(owners);
    if (name) names.push(`${action} › ${name}`);
    else if (name === undefined && !owners.some((frame) => frame[4] === true))
      unnamed.push(`${action} in ${[...new Set(owners.map(([owner]) => owner))].join(' < ')}`);
  }
  return { ...record, actions: [...new Set(names)].filter(Boolean), unnamed };
}

export const recordFiles = (directory) =>
  readdirSync(directory, { recursive: true }).filter((path) =>
    /(?:^|\/)features-\d+\.ndjson$/.test(path),
  );
export const parseRecords = (path) =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

/**
 * Name the actions in the record files that have no names yet. Each lane does this, because the job
 * that compares the lanes has no dependencies to read the source with, and fails for raw records.
 */
export function nameRecords(root, directory) {
  const raw = recordFiles(directory)
    .map((path) => ({ path: join(directory, path), records: parseRecords(join(directory, path)) }))
    .filter(({ records }) => records.some(({ unnamed }) => !unnamed));
  if (!raw.length) return;
  const product = productSource(root);
  const tests = testSource(root, product);
  const resolveAction = createActionResolver(product, tests);
  const nameControl = createControlNamer(product.elements, tests.elements);
  for (const { path, records } of raw) {
    const named = records.map((record) =>
      record.unnamed ? record : nameActions(record, resolveAction, nameControl),
    );
    writeFileSync(path, named.map((record) => `${JSON.stringify(record)}\n`).join(''));
  }
}

/** A masked identifier can collapse adjacent record fields with punctuation between them. */
function collapseFields(form) {
  const parts = [];
  for (const part of form) {
    if (part === DATA && parts.at(-2) === DATA && /^[-_.:/\s]$/.test(parts.at(-1))) parts.pop();
    else parts.push(part);
  }
  return parts;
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
  const exact = new Set([...words].map(maskIdentifier));
  const patterns = forms
    .filter((form) => form.length > 1)
    .map(collapseFields)
    .map((form) => ({ form, pattern: patternOf(form) }));
  const size = (name) => name.replace(/\*/g, '').length;
  const found = new Map();
  const nameOf = (id) => {
    if (exact.has(id)) return id;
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
    // A forwarded prefix with no static suffix tells us nothing about an arbitrary word after it.
    // A masked record field can still match that form.
    const suffix = form
      .slice(1)
      .filter((part) => typeof part === 'string')
      .join('');
    if (
      form[0] === GIVEN &&
      form.includes(DATA) &&
      !/\w/.test(suffix) &&
      !values.slice(1).some((value) => value.includes('*'))
    )
      return false;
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
      return at === 0 && exact.has(value) ? value : '*';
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
