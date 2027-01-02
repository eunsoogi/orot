/** @jest-environment ./test-support/nativeTypeScriptEnvironment.cjs */

import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  installedBy,
  installedObjects,
  isIdentifiable,
  schemaStatements,
  type InstalledObject,
} from '../testSupport/schemaStatementScan';
import { reviewedStatements } from '../testSupport/startupSchemaReview';
import { createNativeCompiler } from '../../../test-support/nativeTypeScript';

// The app's TS target is React Native; these narrow declarations describe Jest's host-only readback.
declare const __dirname: string;
type DirectoryEntry = { readonly name: string; isDirectory(): boolean };
const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): readonly DirectoryEntry[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join, relative } = require('node:path') as {
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
};
const root = join(__dirname, '../../../../..');
const testFolders = /^(?:__\w+__|testSupport|testing|node_modules)$/u;
const testFiles = /\.test\.|\.d\.ts$|TestSupport/u;

const productionFiles = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name);
    if (entry.isDirectory())
      return testFolders.test(entry.name) ? [] : productionFiles(path);
    return /\.tsx?$/u.test(path) && !testFiles.test(entry.name) ? [path] : [];
  });

const compiler = createNativeCompiler();
afterAll(() => compiler.close());
let installed: readonly InstalledObject[];
beforeAll(() =>
  withMigratedDatabase(async connection => {
    const database = guardedNativeDatabase(connection.database);
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    const { rows } = await database.execute(
      'SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL',
    );
    installed = installedObjects(rows);
  }),
);

/** Statements that startup is not shown to cover. */
const uncovered = (path: string, source: string) =>
  schemaStatements(compiler, path, source).filter(
    statement =>
      !isIdentifiable(statement) || !installedBy(installed, statement),
  );

test('startup creates every table, index and trigger that production code can create', () => {
  const found = [join(root, 'apps/mobile/src'), join(root, 'packages')]
    .flatMap(productionFiles)
    .flatMap(path =>
      uncovered(path, readFileSync(path, 'utf8')).map(({ parts }) => ({
        path: relative(root, path),
        sql: parts.join('…').slice(0, 120),
      })),
    );
  // Create a reported object in installFirstWriteSchema. Otherwise the first
  // later write changes the schema number and listed reports stop opening.
  expect(found.filter(({ path }) => !reviewedStatements[path])).toEqual([]);
  // A reviewed file that gains or loses a statement needs a new review.
  const counts = Object.fromEntries(
    Object.keys(reviewedStatements).map(path => [
      path,
      found.filter(item => item.path === path).length,
    ]),
  );
  expect(counts).toEqual(
    Object.fromEntries(
      Object.entries(reviewedStatements).map(([path, { count }]) => [
        path,
        count,
      ]),
    ),
  );
  const names = installed.map(({ name }) => name);
  for (const { installs = [] } of Object.values(reviewedStatements))
    expect(names).toEqual(expect.arrayContaining([...installs]));
});

test.each([
  ['a table', "tx.execute('CREATE TABLE later_only (id TEXT)')"],
  [
    'an index on an installed table',
    'tx.execute(`CREATE INDEX IF NOT EXISTS later_only_idx ON conversation_requests(${column})`)',
  ],
  [
    'a trigger',
    'tx.execute("CREATE TRIGGER later_only AFTER DELETE ON conversation_requests BEGIN SELECT 1; END")',
  ],
  [
    'a table named by a constant',
    "const table = 'later_only'; const read = () => tx.execute(`CREATE TABLE ${table} (id TEXT)`)",
  ],
  [
    'triggers named in a list',
    "for (const action of ['insert']) tx.execute(`CREATE TRIGGER later_only_${action} AFTER ${action} ON conversation_requests BEGIN SELECT 1; END`)",
  ],
  ['a definition from another file', 'tx.execute(`CREATE TABLE ${imported}`)'],
])(
  '%s that only a later read or write creates is reported',
  (_name, source) => {
    expect(uncovered('later.ts', source)).toHaveLength(1);
  },
);

test('an installed object and a connection-only object are not reported', () => {
  const source = `
    tx.execute('CREATE TABLE IF NOT EXISTS conversation_workflow_resumes (id TEXT)');
    tx.execute('CREATE TEMP TABLE scratch (id TEXT)');`;
  expect(uncovered('later.ts', source)).toEqual([]);
});
