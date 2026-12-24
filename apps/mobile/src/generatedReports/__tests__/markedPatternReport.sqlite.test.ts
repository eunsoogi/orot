import type { SqlDatabase } from '@orot/storage';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { deletePreparedVisitQuestions } from '../../storage/deletePreparedVisitQuestions';
import {
  listSavedPatternAttachments,
  readSavedPatternAttachment,
} from '../../storage/savedPatternAttachment';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  allowed,
  find,
  tablesNaming,
} from '../../storage/testSupport/savedDailyReportDays';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import {
  listGeneratedReports,
  listRecentMaterial,
  readProtectedOrdinaryCatalog,
} from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { readConversationMaterialLease } from '../conversationMaterialKind';
import { canRemoveCatalogRow } from '../otherCatalogExclusions';
import { createGeneratedReportReader } from '../readers';
import {
  markPattern,
  markedPatternStates,
  patternAnswer,
  savePattern,
  storedAnswers,
  withReopenedPattern,
} from '../testSupport/markedPattern';

const signal = new AbortController().signal;
const current = () => true;
const ids = (rows: readonly { id: string }[]) => rows.map(row => row.id);
const attachable = async (db: SqlDatabase) =>
  ids(await listSavedPatternAttachments(db, current));
const unmark = (db: SqlDatabase) =>
  db.execute("DELETE FROM conversation_invalid_parents WHERE id = 'pattern'");

test.each(markedPatternStates)(
  'Records lists a comparison that was %s as unavailable, and nothing reads it',
  (_name, close) =>
    withReopenedPattern(close, async (db, storage, before) => {
      const row = await find(db, 'pattern');
      expect(row).toMatchObject({
        origin: 'conversation',
        kind: 'health_pattern',
        unavailable: true,
      });
      expect(ids(await listGeneratedReports(db))).toEqual(['pattern', 'other']);
      expect(ids(await listRecentMaterial(db))).toEqual(['other']);
      expect(ids(await readProtectedOrdinaryCatalog(db))).toEqual(['other']);

      expect(await attachable(db)).toEqual(['other']);
      expect(await readSavedPatternAttachment(db, 'pattern', current)).toBe(
        null,
      );
      expect(
        await readSavedPatternAttachment(db, 'other', current),
      ).not.toBeNull();
      // The lease refuses the mark itself, whatever the listed row says.
      for (const unavailable of [true, false]) {
        const listed = { ...row, unavailable };
        expect(await readConversationMaterialLease(db, listed)).toBeNull();
        const reader = createGeneratedReportReader(
          db,
          undefined,
          owner => owner === db,
        );
        expect(await reader.read(listed, signal)).toBeNull();
      }
      expect(
        await readConversationMaterialLease(db, await find(db, 'other')),
      ).not.toBeNull();
      // The conversation still leaves the turn out, and no row was changed.
      const shown = await conversationSavedHistoryDisplayOption(
        async () => storage as never,
      )('selected', 0, signal);
      expect(ids(shown.rows)).toEqual(['other']);
      expect(await storedAnswers(db)).toEqual(before);
    }),
);

test.each(markedPatternStates)(
  'the person deletes a comparison that was %s, and only the question stays',
  (_name, close) =>
    withReopenedPattern(close, async (db, storage, before) => {
      const row = await find(db, 'pattern');
      expect(canRemoveCatalogRow(row)).toBe(true);
      const remove = await prepareConversationCatalogRemoval(db, row, allowed);
      // Preparing the confirmation deletes nothing.
      expect(await storedAnswers(db)).toEqual(before);
      expect(await remove?.()).toBe(true);
      expect(await tablesNaming(db, [patternAnswer])).toEqual([]);
      expect(ids(await listGeneratedReports(db))).toEqual(['other']);
      expect((await storedAnswers(db)).answers).toEqual(
        before.answers.filter(answer => answer.id === 'other'),
      );
      expect(
        await storage.readSessionPresentationMany('selected', 0, ['pattern']),
      ).toEqual([
        expect.objectContaining({
          status: 'authored',
          question: 'Synthetic question',
        }),
      ]);
    }),
);

test.each([
  ['closes', async () => {}, markPattern],
  ['opens', markPattern, unmark],
])(
  'a comparison that %s during the confirmation is not deleted',
  async (_name, before, during) => {
    const f = await setup();
    try {
      await savePattern(f);
      await before(f.db);
      const row = await find(f.db, 'pattern');
      const remove = await prepareConversationCatalogRemoval(
        f.db,
        row,
        allowed,
      );
      expect(remove).toBeDefined();
      await during(f.db);
      expect(await remove!()).toBe(false);
      expect(await find(f.db, 'pattern')).toMatchObject({
        unavailable: !row.unavailable,
      });
    } finally {
      f.close();
    }
  },
);

test('deleting the conversation or all data still removes a marked comparison', async () => {
  await withReopenedPattern(markPattern, async (db, storage) => {
    const version = await storage.hideSession('selected', 0);
    expect(await listGeneratedReports(db)).toEqual([]);
    await storage.finalizeHiddenSession('selected', version!);
    expect(
      await tablesNaming(db, [patternAnswer, 'Synthetic question']),
    ).toEqual([]);
  });
  const f = await setup();
  try {
    await savePattern(f);
    await markPattern(f.db);
    await f.repository.deleteAllLocalData();
    expect(
      await tablesNaming(f.db, [patternAnswer, 'Synthetic question']),
    ).toEqual([]);
  } finally {
    f.close();
  }
});

test('the one app write that marks a stored answer leaves comparisons readable', async () => {
  const f = await setup();
  try {
    const visitQuestions = {
      appointmentId: 'visit',
      candidates: ['question', 'unsaved'].map(id => ({
        identity: { id },
        questionText: 'Synthetic ' + id,
      })),
    };
    await f.db.execute(
      "INSERT INTO visit_questions(id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('question',?1,?1,?1,?2)",
      [date, JSON.stringify({ appointmentId: 'visit' })],
    );
    await f.db.execute(
      "INSERT INTO conversation_artifacts VALUES ('visit-answer','selected',?,?)",
      [date, JSON.stringify({ visitQuestions })],
    );
    await savePattern(f);
    // The writer refuses an answer that holds both results.
    await expect(
      f.save('both', {
        healthPattern: savedHealthPattern,
        sources: [f.personal],
        citations: [f.personal.reference],
        visitQuestions: visitQuestions as never,
      }),
    ).rejects.toThrow('cannot be saved');
    await f.db.transaction(async tx => {
      await deletePreparedVisitQuestions(tx, 'visit', ['question']);
    });
    expect((await storedAnswers(f.db)).marks).toEqual([{ id: 'visit-answer' }]);
    expect(await find(f.db, 'pattern')).toMatchObject({ unavailable: false });
    expect(await attachable(f.db)).toEqual(['pattern']);
  } finally {
    f.close();
  }
});
