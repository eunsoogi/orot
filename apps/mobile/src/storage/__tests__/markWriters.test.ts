import { assertWritableRecordKind } from '../../../../../packages/storage/src/recordPersistence';
import { maintainedSourceFiles } from '../../../test-support/maintainedSourceFiles';
import { markTables, markWriters } from '../testSupport/markWriters';

// The mobile tsconfig has no Node types; Jest runs this file in Node.
declare const __dirname: string;
const { existsSync, readdirSync, readFileSync } = require('node:fs') as {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { basename, join } = require('node:path') as {
  basename(path: string): string;
  join(...paths: string[]): string;
};

const root = join(__dirname, '../../../../..');
const files = [
  join(root, 'apps/mobile/src'),
  ...readdirSync(join(root, 'packages')).map(name =>
    join(root, 'packages', name, 'src'),
  ),
]
  .filter(existsSync)
  .flatMap(maintainedSourceFiles)
  .filter(file => !file.includes('testSupport'))
  .map(file => ({ name: basename(file), text: readFileSync(file, 'utf8') }));

const constants = (text: string, declared: string) =>
  [
    ...text.matchAll(
      new RegExp(`${declared}const (\\w+)(?:: string)? =\\s*'(\\w+)'`, 'g'),
    ),
  ].map(([, name, value]) => [name!, value!] as const);
const exported = new Map(
  files.flatMap(({ text }) => constants(text, 'export ')),
);
const statement = {
  write: '(?:INSERT(?:\\s+OR\\s+\\w+)?\\s+INTO|REPLACE\\s+INTO|UPDATE)',
  edit: 'UPDATE',
};

/** The tables that the SQL in this file writes. A name that is only known when
 * it runs stays as the expression. */
function written(text: string, event: keyof typeof statement) {
  const own = new Map(constants(text, ''));
  return [
    ...text.matchAll(
      new RegExp(`\\b${statement[event]}\\s+(?:\\$\\{(\\w+)\\}|(\\w+))`, 'g'),
    ),
  ].map(
    ([, name, table]) =>
      table ?? own.get(name!) ?? exported.get(name!) ?? `\${${name}}`,
  );
}
const writersOf = (table: string, event: keyof typeof statement = 'write') =>
  files
    .filter(({ text }) => written(text, event).includes(table))
    .map(({ name }) => name)
    .sort();

/** It writes saved_report_source_edits, whose name it receives. */
const receiptsByName = 'olderReportClosures.ts';
/** Files that name a mark table and write one under a name that the search above
 * cannot follow. The others write tables of their own. */
const receivesItsTable: Readonly<Record<string, readonly string[]>> = {
  [receiptsByName]: ['${receipts}'],
  'authoredMemoryRetirement.ts': ['${suppression}'],
  'carriedSummarySchema.ts': ['${summary}', '${copies}'],
  'conversationSessionStarts.ts': ['${summaries}'],
  'conversationVoiceObservedCaptionStorage.ts': ['${copy}'],
  'legacySymptomDeletion.ts': ['${pendingTable}'],
};

test('every code that writes a mark is in the list', () => {
  const listed = (table: string) =>
    [
      ...new Set(markWriters[table]!.flatMap(({ files: names }) => names)),
    ].sort();
  for (const table of markTables) {
    const byName = listed(table).filter(name => name === receiptsByName);
    expect({
      table,
      files: [...writersOf(table), ...byName].sort(),
    }).toEqual({ table, files: listed(table) });
  }
});

test('no code writes a mark table under a name that this list cannot see', () => {
  const unseen = files.flatMap(({ name, text }) => {
    if (!markTables.some(table => text.includes(table))) return [];
    const names = written(text, 'write').filter(table => table.includes('$'));
    return names.length ? [[name, [...new Set(names)]] as const] : [];
  });
  expect(Object.fromEntries(unseen)).toEqual(receivesItsTable);
});

test('the changes that the table of marks calls impossible have no writer', () => {
  // The rows of a transcript are only added, and a sent photo is never edited.
  expect(() => assertWritableRecordKind('transcript_segment')).toThrow();
  expect(writersOf('transcript_segments', 'edit')).toEqual([]);
  expect(writersOf('conversation_direct_photo_replies', 'edit')).toEqual([]);
  // The only UPDATE of the generation changes no row: it takes the write lock.
  const generation = 'conversation_artifact_generation';
  expect(writersOf(generation, 'edit')).toEqual([
    'conversationArtifactAppend.ts',
  ]);
  const append = files.find(
    ({ name }) => name === 'conversationArtifactAppend.ts',
  )!;
  expect(
    append.text.match(/UPDATE conversation_artifact_generation.*/g),
  ).toEqual([expect.stringContaining('SET generation = generation WHERE 0')]);
});
