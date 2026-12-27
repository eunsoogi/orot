import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

const reports = ['typed', 'legacy'];
const heard = {
  id: 'heard-answer:live-1-1:2:synthetic',
  owner: { id: 'selected', version: 0 },
  answer: '  합성 자막 답변\n그대로 ',
  current: () => true,
};
const schema = [
  'heard_call_answer_session_removed',
  'heard_call_answer_unlinked',
  'heard_call_answers',
  'saved_conversation_answer_refs',
];
const launch = (database: SqlDatabase) =>
  completeCanonicalLocalStorageSetup(
    database,
    createRecordRepository(database),
    () => true,
  );
const rows = async (database: SqlDatabase, sql: string) =>
  (await database.execute(sql)).rows;
const cookie = (database: SqlDatabase) =>
  rows(database, 'PRAGMA schema_version');
const installed = async (database: SqlDatabase) =>
  (
    await rows(
      database,
      `SELECT name FROM sqlite_master WHERE name IN ('${schema.join("','")}') ORDER BY name`,
    )
  ).map(row => row.name);
/** Every saved row of every table, whichever setup owns it. */
async function savedRows(database: SqlDatabase) {
  const tables = await rows(
    database,
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const saved: Record<string, unknown> = {};
  for (const { name } of tables)
    saved[String(name)] = await rows(database, `SELECT * FROM "${name}"`);
  return saved;
}

test('reports already listed open right after the first answer heard on a call is saved', () =>
  withSavedReports(
    async () => {},
    async ({ database, unopened }) => {
      await launch(database);
      const reader = createGeneratedReportReader(
        database,
        {
          data: unopened,
          records: jest.fn(async () => createRecordRepository(database)),
        },
        () => true,
      );
      const listed = await reader.list();
      const before = await cookie(database);
      const storage = createConversationArtifactStorage(database);
      expect(await storage.saveHeardCallAnswer(heard)).toBe(true);
      for (const id of reports) {
        const detail = await reader.read(
          listed.find(item => item.id === id)!,
          new AbortController().signal,
          jest.fn(),
          undefined,
          true,
        );
        expect(JSON.stringify(detail)).toContain('First');
      }
      expect(
        await storage.readSavedConversationAnswer(heard.id, () => true),
      ).toBe(heard.answer);
      expect(await cookie(database)).toEqual(before);
    },
  ));

test('an earlier database gets the table at its first launch and the next launch changes nothing', () =>
  withSavedReports(
    async () => {},
    async ({ database }) => {
      const reportText = () =>
        rows(
          database,
          'SELECT id, result_json FROM conversation_artifacts ORDER BY id',
        );
      const text = await reportText();
      expect(await installed(database)).toEqual([]);
      await launch(database);
      expect(await installed(database)).toEqual(schema);
      expect(await reportText()).toEqual(text);

      const storage = createConversationArtifactStorage(database);
      await storage.saveHeardCallAnswer(heard);
      const before = [await cookie(database), await savedRows(database)];
      // A new launch owns a new facade over the same file.
      await launch(guardedNativeDatabase({ ...database }));
      expect([await cookie(database), await savedRows(database)]).toEqual(
        before,
      );
      expect(
        await storage.readSavedConversationAnswer(heard.id, () => true),
      ).toBe(heard.answer);
    },
  ));
