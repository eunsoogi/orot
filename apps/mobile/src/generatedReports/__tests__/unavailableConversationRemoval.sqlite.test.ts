import type { SqlDatabase } from '@orot/storage';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  allowed,
  find,
  tablesNaming,
} from '../../storage/testSupport/savedDailyReportDays';
import { listGeneratedReports } from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { canRemoveCatalogRow } from '../otherCatalogExclusions';
import { saveAttachmentPossibility } from '../testSupport/attachmentPossibility';

type Fixture = Awaited<ReturnType<typeof setup>>;
const answer = 'Synthetic text of the unavailable answer';
const photo = '11111111-1111-4111-8111-111111111111';

const plain = (f: Fixture) =>
  f.save('target', { answer, entryIntent: 'possibilities' });
const attachment = async (f: Fixture) => {
  await saveAttachmentPossibility(f, 'target', photo, undefined, answer);
};

const mark = (database: SqlDatabase) =>
  database.execute(
    "INSERT INTO conversation_invalid_parents VALUES ('target')",
  );
const open = (database: SqlDatabase) =>
  database.execute(
    "DELETE FROM conversation_invalid_parents WHERE id='target'",
  );
const rewrite = (database: SqlDatabase) =>
  database.execute(
    "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.modelId', 'synthetic-rewritten') WHERE id = 'target'",
  );

async function withAnswers(
  save: (f: Fixture) => Promise<unknown>,
  run: (f: Fixture) => Promise<void>,
) {
  const f = await setup();
  try {
    await save(f);
    await f.save('other', { entryIntent: 'possibilities' });
    await run(f);
  } finally {
    f.close();
  }
}

const others = async (database: SqlDatabase) =>
  (
    await database.execute(
      "SELECT * FROM conversation_artifacts WHERE id <> 'target' ORDER BY id",
    )
  ).rows;

test.each([
  ['a typed question', 'closed', plain, mark],
  ['a typed question', 'rewritten', plain, rewrite],
  ['a question with a photo', 'closed', attachment, mark],
  ['a question with a photo', 'rewritten', attachment, rewrite],
])(
  'an unavailable Disease Possibility answer to %s that was %s is deleted by the person',
  (_question, _name, save, close) =>
    withAnswers(save, async f => {
      await close(f.db);
      const row = await find(f.db, 'target');
      expect(row).toMatchObject({ kind: 'possibilities', unavailable: true });
      expect(await tablesNaming(f.db, [answer])).toContain(
        'conversation_artifacts',
      );
      const before = await others(f.db);
      expect(canRemoveCatalogRow(row)).toBe(true);
      const run = await prepareConversationCatalogRemoval(f.db, row, allowed);
      expect(await run?.()).toBe(true);
      expect((await listGeneratedReports(f.db)).map(item => item.id)).toEqual([
        'other',
      ]);
      expect(await tablesNaming(f.db, [answer])).toEqual([]);
      expect(await others(f.db)).toEqual(before);
    }),
);

test.each([
  ['starts', open, mark],
  ['stops', mark, open],
])(
  'an answer that %s being unavailable during the confirmation is not deleted',
  (_name, before, during) =>
    withAnswers(plain, async f => {
      await before(f.db);
      const row = await find(f.db, 'target');
      const run = await prepareConversationCatalogRemoval(f.db, row, allowed);
      expect(run).toBeDefined();
      await during(f.db);
      expect(await run!()).toBe(false);
      expect(await find(f.db, 'target')).toMatchObject({
        unavailable: !row.unavailable,
      });
    }),
);
