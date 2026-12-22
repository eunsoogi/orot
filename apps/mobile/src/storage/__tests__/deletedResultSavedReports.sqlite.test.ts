import '../../../test-support/mocks/conversationExecution';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { prepareConversationCatalogRemoval } from '../../generatedReports/conversationCatalogExclusions';
import { prepareOtherCatalogRemoval } from '../../generatedReports/otherCatalogExclusions';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import {
  expectReviewedListKept,
  saveReviewedList,
} from '../testSupport/reviewedListOverSources';
import {
  directReports,
  expectReportsKept,
  saveReportsOn,
} from '../testSupport/reportsBuiltOnResult';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import {
  expectClosed,
  expectShown,
  generated,
  openRecordLink,
  result,
  saveResearch,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';

/** Delete one saved result, as its row in Records does. */
async function removeResult(f: Fixture, id: string) {
  const row = (
    await createGeneratedReportReader(
      f.db,
      { data: jest.fn(), records: jest.fn() },
      () => true,
    ).list()
  ).find(item => item.id === id)!;
  const authority = { current: () => true, confirmProtected: async () => true };
  const remove = await (row.origin === 'conversation'
    ? prepareConversationCatalogRemoval(f.db, row, authority)
    : prepareOtherCatalogRemoval(f.db, row, authority));
  expect(await remove?.()).toBe(true);
}

const parents = {
  'a saved summary': async (f: Fixture) =>
    generated(
      'generated_summary',
      'health-summary',
      'symptom_summary',
      await f.summaryStorage.read('health-summary'),
    ),
  'a saved answer': async (f: Fixture) =>
    generated(
      'generated_conversation',
      'typed',
      'conversation_turn',
      await f.storage.read('typed'),
    ),
} as const;

describe.each(Object.entries(parents))('%s', (name, read) => {
  const id = name === 'a saved summary' ? 'health-summary' : 'typed';

  test('stays deleted, and the reports and research built on it stay saved', () =>
    withSavedReports(
      async f => {
        const source = await read(f);
        await saveReportsOn(f, source);
        await saveResearch(f, source);
        await removeResult(f, id);
      },
      async opened => {
        await expectReportsKept(opened);
        await expectShown(opened);
        await expectClosed(opened);
        expect(await opened.records(id)).toBe('not listed');
        for (const report of ['yields-possibility', 'built-answer'])
          expect(await opened.tapFirstSource(report)).toEqual({
            status: 'missing',
          });
        expect((await openRecordLink(opened)).source).toEqual({
          status: 'missing',
        });
      },
    ));

  test('leaves the reviewed list and the visit answer built on it', () =>
    withSavedReports(async f => {
      const { kind, revision, reference } = await read(f);
      const { type } = reference.locator;
      await saveReviewedList(f, [], [
        { kind, id, revision, type },
      ] as Parameters<typeof saveReviewedList>[2]);
      await removeResult(f, id);
    }, expectReviewedListKept));
});

test('reports and the reviewed list built on deleted research stay saved', () =>
  withSavedReports(
    async f => {
      const { research, source } = await saveResearch(f);
      await research.append(
        [{ ...result([source]), requestKey: 'later-request' }],
        await research.currentGeneration(),
        undefined,
        { id: 'selected', version: 0 },
      );
      await saveReportsOn(f, source);
      await saveReviewedList(
        f,
        [],
        [
          {
            kind: 'generated_research',
            id: 'research-1',
            revision: source.revision,
            type: 'research_web_explanation',
          },
        ],
      );
      await research.remove(1);
    },
    async opened => {
      await expectReportsKept(opened);
      expect(await opened.conversation('report')).toMatchObject({
        answer: savedAnswer,
      });
      expect(await opened.records('built-summary')).toContain(
        'Summary built on research',
      );
      expect(await opened.tapFirstSource('report')).toEqual({
        status: 'missing',
      });
      expect(await opened.research.readSaved(1)).toBeNull();
      expect(await opened.research.readSaved(2)).not.toBeNull();
      expect(await opened.research.read(2)).toBeNull();
      await expectReviewedListKept(opened);
    },
  ));

test('deleting some Visit Questions of a saved answer keeps what was built on it', () =>
  withSavedReports(
    async f => {
      const { visitQuestions } = (await f.storage.read('visit'))!;
      const [first] = visitQuestions!.candidates;
      const { appointmentId } = visitQuestions!;
      await f.save('drafts', {
        ...(await f.storage.read('visit'))!,
        id: 'drafts',
        visitQuestions: {
          ...visitQuestions!,
          candidates: [first!, { ...first!, identity: { id: 'other' } }],
        },
      });
      const draft = generated(
        'generated_conversation',
        'drafts',
        'conversation_turn',
        await f.storage.read('drafts'),
      );
      await saveReportsOn(f, draft);
      await saveResearch(f, draft);
      await f.repository.put(
        'visit_question',
        question('other', appointmentId, 1, []),
      );
      await f.db.transaction(async tx => {
        await deletePreparedVisitQuestions(tx, appointmentId, ['other']);
      });
    },
    async opened => {
      await expectReportsKept(opened);
      await expectShown(opened);
      await expectClosed(opened);
      const { rows } = await opened.database.execute(
        "SELECT json_array_length(result_json, '$.visitQuestions.candidates') AS left FROM conversation_artifacts WHERE id = 'drafts'",
      );
      expect(rows).toEqual([{ left: 1 }]);
    },
  ));

test('a rewritten answer still takes along what was built on it', () =>
  withSavedReports(
    async f => {
      await saveReportsOn(f, await parents['a saved answer'](f));
      await f.db.execute(
        "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.answer', 'Rewritten') WHERE id = 'typed'",
      );
    },
    async opened => {
      for (const id of [...directReports, 'second-answer'])
        expect(await opened.conversation(id)).toBeNull();
      expect(await opened.records('direct-summary')).toBe('not listed');
    },
  ));

test('an existing database gets the new rules, and what they removed before stays gone', () =>
  withSavedReports(
    async f => {
      await saveReportsOn(f, await parents['a saved answer'](f));
      await f.save('left-behind', {
        answer: savedAnswer,
        sources: [f.personal],
        citations: [f.personal.reference],
      });
      // An earlier build had already removed the parent of this answer.
      await f.db.execute(
        "INSERT INTO conversation_artifact_sources VALUES ('left-behind', 'generated_conversation', 'gone')",
      );
      await f.db.execute(
        "INSERT INTO conversation_deleted_artifacts VALUES ('gone')",
      );
      for (const [name, table] of [
        ['conversation_parent_delete', 'conversation_artifacts'],
        ['conversation_generated_summary_removed', 'conversation_artifacts'],
        ['conversation_summary_removed', 'symptom_summary_runs'],
      ]) {
        await f.db.execute(`DROP TRIGGER IF EXISTS ${name}`);
        await f.db.execute(
          `CREATE TRIGGER ${name} AFTER DELETE ON ${table} BEGIN
          DELETE FROM symptom_summary_runs WHERE id = 'direct-summary';
          DELETE FROM conversation_artifacts WHERE id IN ('yields-possibility', 'built-answer', 'second-answer'); END`,
        );
      }
    },
    async opened => {
      await opened.database.execute(
        "DELETE FROM conversation_artifacts WHERE id = 'typed'",
      );
      await expectReportsKept(opened);
      expect(await opened.conversation('left-behind')).toBeNull();
    },
  ));
