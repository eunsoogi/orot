import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkoutFiles } from './repository-files.mjs';
import { createControlNamer, nameControls } from './user-feature-control-names.mjs';
import { createActionResolver } from './user-feature-list.mjs';
import { readAppSource } from './user-feature-source.mjs';

// Gives the actions in the records of a test run the names that the feature list uses.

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
    readFiles(root, (path) => !isProduct(path)).filter(({ text }) =>
      /testID|\bon[A-Z]\w*[=:]/i.test(text),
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
    else if (name === undefined)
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
