import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { ensureStepEndIndex } from '../../healthEvidence/healthContext/stepEndIndex';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { installFirstWriteSchema } from '../firstWriteSchema';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { firstWrites, registerResume } from '../testSupport/firstSchemaWrites';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

const conversations = ['typed', 'legacy'];
const launch = (database: SqlDatabase) =>
  completeCanonicalLocalStorageSetup(
    database,
    createRecordRepository(database),
    () => true,
  );
const cookie = async (database: SqlDatabase) =>
  (await database.execute('PRAGMA schema_version')).rows[0]?.schema_version;
const rows = async (database: SqlDatabase, sql: string) =>
  (await database.execute(sql)).rows;
const saved = async (database: SqlDatabase) => [
  await rows(
    database,
    `SELECT id, result_json AS body FROM conversation_artifacts
     UNION ALL SELECT id, result_json FROM symptom_summary_runs ORDER BY id`,
  ),
  await rows(database, 'SELECT * FROM conversation_requests ORDER BY id'),
  await rows(database, 'SELECT * FROM conversation_workflow_resumes'),
];
/** Lists the reports as Records does and opens them later from those rows. */
async function listReports(
  database: SqlDatabase,
  data: () => Promise<AiFeatureLocalData>,
) {
  const reader = createGeneratedReportReader(
    database,
    {
      data,
      records: jest.fn(async () => createRecordRepository(database)),
    },
    () => true,
  );
  const listed = await reader.list();
  return async (id: string) =>
    JSON.stringify(
      await reader.read(
        listed.find(item => item.id === id)!,
        new AbortController().signal,
        jest.fn(),
        undefined,
        true,
      ),
    );
}

test.each(firstWrites)(
  'reports already listed open right after the first write of %s',
  (_name, write) =>
    withSavedReports(
      async () => {},
      async ({ database, unopened }) => {
        await launch(database);
        const open = await listReports(database, unopened);
        const before = await cookie(database);
        await write(database);
        for (const id of conversations)
          expect(await open(id)).toContain('First');
        expect(await cookie(database)).toBe(before);
      },
    ),
);

test('reports already listed open right after the step index is created', () =>
  withSavedReports(
    async () => {},
    async ({ database, unopened }) => {
      await launch(database);
      const open = await listReports(database, unopened);
      const before = await cookie(database);
      await ensureStepEndIndex(database, () => true);
      expect(await cookie(database)).toBe(Number(before) + 1);
      for (const id of conversations) expect(await open(id)).toContain('First');
      // Only this one index is exempt, not whatever changes the schema next.
      await database.execute('CREATE TABLE synthetic_later (id TEXT)');
      expect(await open('typed')).toBe('null');
    },
  ));

test('an earlier database gets the schema at one launch and keeps saved rows', () =>
  withSavedReports(
    // An earlier version already registered an interrupted turn.
    f => registerResume(f.db),
    async ({ database }) => {
      const objects = async () =>
        (
          await rows(
            database,
            "SELECT name FROM sqlite_master WHERE type IN ('table','index','trigger')",
          )
        ).map(row => row.name);
      const before = await saved(database);
      expect(before[2]).toHaveLength(1);
      expect(await objects()).not.toContain('conversation_operation_journal');
      await launch(database);
      expect(await objects()).toContain('conversation_operation_journal');
      expect(await saved(database)).toEqual(before);
    },
  ));

test('a launch over a database that has everything changes nothing', () =>
  withSavedReports(
    async f => {
      await launch(guardedNativeDatabase(f.db));
      await registerResume(f.db);
    },
    async ({ database }) => {
      const state = async () => [await cookie(database), await saved(database)];
      const changes = () => rows(database, 'SELECT total_changes() AS n');
      const before = await state();
      await launch(database);
      expect(await state()).toEqual(before);
      const written = await changes();
      await database.transaction(installFirstWriteSchema);
      expect(await changes()).toEqual(written);
      expect(await state()).toEqual(before);
    },
  ));

test.each([
  [
    'rewritten',
    "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Synthetic replacement') WHERE id='typed'",
  ],
  [
    'hidden',
    "UPDATE conversation_artifact_sessions SET hidden=1, version=version+1 WHERE id='selected'",
  ],
  ['deleted', "DELETE FROM conversation_artifacts WHERE id='typed'"],
])('a report %s after the first resume write does not open', (_name, change) =>
  withSavedReports(
    async () => {},
    async ({ database, unopened }) => {
      await launch(database);
      const open = await listReports(database, unopened);
      await registerResume(database);
      expect(await open('typed')).toContain('First');
      await database.execute(change);
      expect(await open('typed')).toBe('null');
    },
  ),
);
