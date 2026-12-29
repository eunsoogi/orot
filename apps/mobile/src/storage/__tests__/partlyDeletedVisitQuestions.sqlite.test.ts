import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import {
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import type { Fixture } from '../testSupport/savedResearchOverOneRecord';
import {
  afterRestart,
  openTo,
  shown,
  usable,
  words,
} from '../testSupport/readersOfVisitAnswer';
import {
  answerId as id,
  answerText,
  deleteQuestions,
  isMarkedRewritten,
  named,
  opening,
  placesOf,
  questionIds,
  rewriteAnswer,
  saveVisitAnswer,
  wordOf,
} from '../testSupport/visitAnswerWithFiveQuestions';

const deletions = [
  ['no question', [], questionIds],
  ['two questions at once', [['q4', 'q5']], ['q1', 'q2', 'q3']],
  ['two questions, one after the other', [['q4'], ['q5']], ['q1', 'q2', 'q3']],
  [
    'all but one',
    [
      ['q5', 'q4'],
      ['q1', 'q3'],
    ],
    ['q2'],
  ],
] as const;

describe.each(deletions)('after the deletion of %s', (name, steps, left) => {
  const gone = steps.flat().map(wordOf);
  const change = async (f: Fixture) => {
    for (const step of steps) await deleteQuestions(f.db, ...step);
  };
  const kept = steps.length ? undefined : opening;

  test('the answer stays in its place with the other questions', async () => {
    let before = -1;
    await afterRestart(
      async () => {},
      async opened => {
        before = (await shown(opened)).position;
      },
    );
    expect(before).toBeGreaterThanOrEqual(0);
    await afterRestart(change, async opened => {
      const row = { createdAt: savedAt, answer: answerText(), opening: kept };
      expect(await shown(opened)).toEqual({
        position: before,
        conversation: row,
        joined: row,
        questions: words(...left),
        citation: 'available',
        bookmarks: 1,
        bookmark: words(...left),
      });
      expect(await opened.records(id)).toBe('not listed');
      expect(await isMarkedRewritten(opened.database)).toBe(false);
    });
  });

  test('every other reader still has the answer', () =>
    afterRestart(
      change,
      async opened => {
        expect(await usable(opened)).toEqual(openTo(words(...left)));
      },
      false,
    ));

  test('no table holds a deleted question', () =>
    afterRestart(change, async ({ database }) => {
      for (const word of gone)
        expect(await placesOf(database, new RegExp(word))).toEqual([]);
      const openings = await placesOf(database, /Opening that repeats/);
      expect(openings).toEqual(
        steps.length
          ? []
          : [
              'conversation_artifacts.result_json',
              'conversation_requests.reviewed_opening_json',
            ],
      );
    }));
});

test('a deletion after a restart leaves the answer with the questions that remain', () =>
  afterRestart(
    f => deleteQuestions(f.db, 'q5'),
    async opened => {
      await deleteQuestions(opened.database, 'q4');
      expect(await shown(opened)).toMatchObject({
        questions: words('q1', 'q2', 'q3'),
        bookmark: words('q1', 'q2', 'q3'),
      });
      expect(await placesOf(opened.database, /MARKER-[45]/)).toEqual([]);
    },
  ));

test('several deletions in one transaction are one for the reader', () =>
  afterRestart(
    f =>
      f.db.transaction(async tx => {
        const once: SqlDatabase = {
          execute: tx.execute.bind(tx),
          transaction: work => work(tx),
        };
        await deleteQuestions(once, 'q5');
        await deleteQuestions(once, 'q4');
      }),
    async opened => {
      expect(await shown(opened)).toMatchObject({
        questions: words('q1', 'q2', 'q3'),
        bookmark: words('q1', 'q2', 'q3'),
      });
    },
  ));

test('a deletion that fails changes nothing', () =>
  afterRestart(
    async f => {
      await expect(
        f.db.transaction(async tx => {
          await deleteQuestions(
            { execute: tx.execute.bind(tx), transaction: work => work(tx) },
            'q4',
          );
          throw new Error('Synthetic rollback');
        }),
      ).rejects.toThrow('Synthetic rollback');
    },
    async opened => {
      expect(await shown(opened)).toMatchObject({
        conversation: { opening },
        questions: words(...questionIds),
        bookmark: words(...questionIds),
      });
    },
  ));

test('deleting every question deletes the answer while keeping the authored user message', () =>
  afterRestart(
    f => deleteQuestions(f.db, ...questionIds),
    async opened => {
      const db = opened.database;
      expect(await opened.storage.read(id)).toBeNull();
      expect(await shown(opened)).toMatchObject({
        bookmark: [],
        bookmarks: 0,
        conversation: { answer: false, opening: undefined },
        joined: { answer: false, opening: undefined },
        position: 0,
        questions: 'none',
      });
      expect(await placesOf(db, /MARKER-/)).toEqual([]);
      const { rows } = await db.execute(
        'SELECT 1 FROM conversation_deleted_artifacts WHERE id = ?',
        [id],
      );
      expect(rows).toHaveLength(1);
    },
  ));

/** What the app keeps next to the questions belongs to the whole list. */
const visitQuestionGeneration = {
  version: 1,
  caveats: [],
  notices: ['Synthetic line about a photo'],
};
test.each([
  ['stay when only a question goes', [], false],
  ['close the answer when they change with it', ['Edited line'], true],
] as const)('the notes of the list %s', (_name, notices, closed) =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f, { visitQuestionGeneration });
      if (closed)
        await rewriteAnswer(
          f.db,
          `json_set(result_json, '$.visitQuestionGeneration.notices', json('${JSON.stringify(notices)}'))`,
        );
      else await deleteQuestions(f.db, 'q4');
    },
    async ({ database, storage }) => {
      expect(await isMarkedRewritten(database)).toBe(closed);
      const saved = await storage.read(id);
      expect(named(saved)).toEqual(closed ? [] : words('q1', 'q2', 'q3', 'q5'));
      expect(saved?.visitQuestionGeneration).toEqual(
        closed ? undefined : visitQuestionGeneration,
      );
    },
  ),
);
