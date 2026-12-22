import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { savedReportAccessWithdrawnBatch } from '../savedReportDisplayAccess';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { prepareConversationCatalogRemoval } from '../../generatedReports/conversationCatalogExclusions';
import { prepareOtherCatalogRemoval } from '../../generatedReports/otherCatalogExclusions';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import {
  expectReviewedListKept,
  saveReviewedList,
} from '../testSupport/reviewedListOverSources';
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

type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
type Source = ReturnType<typeof generated>;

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

// The newest report by ID, so that At a Glance shows it.
const direct = ['yields-possibility', 'built-answer'];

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

/** Reports built directly on `source`, and one that is built on a report. */
async function saveReportsOn(f: Fixture, source: Source) {
  const built = { sources: [source], citations: [source.reference] };
  await f.save('yields-possibility', {
    ...built,
    answer: savedAnswer,
    entryIntent: 'possibilities',
  });
  await f.save('built-answer', { ...built, answer: savedAnswer });
  await f.summaryStorage.append({
    ...f.saved,
    id: 'direct-summary',
    sources: [source],
    analysis: {
      ...f.saved.analysis,
      hypotheses: f.saved.analysis.hypotheses.map(section => ({
        ...section,
        summary: 'Summary built on a result',
        supportingEvidence: [source.reference],
        contraryEvidence: [],
      })),
    },
  });
  const summary = generated(
    'generated_summary',
    'direct-summary',
    'symptom_summary',
    await f.summaryStorage.read('direct-summary'),
  );
  await f.save('second-answer', {
    answer: savedAnswer,
    sources: [summary],
    citations: [summary.reference],
  });
}

async function expectReportsKept(opened: Opened) {
  for (const id of ['yields-possibility', 'built-answer', 'second-answer'])
    expect(await opened.conversation(id)).toMatchObject({
      answer: savedAnswer,
    });
  expect(await opened.records('yields-possibility')).toContain('First');
  expect(await opened.records('direct-summary')).toContain(
    'Summary built on a result',
  );
  expect(await opened.overviewPossibility()).toBe('yields-possibility');
  expect(await opened.tapFirstSource('second-answer')).toMatchObject({
    status: 'available',
  });
  expect(opened.unopened).not.toHaveBeenCalled();
  // Kept for display only.
  for (const id of [...direct, 'second-answer'])
    expect(await opened.storage.read(id).catch(() => null)).toBeNull();
  expect(
    [
      ...(await savedReportAccessWithdrawnBatch(opened.database, direct)),
    ].sort(),
  ).toEqual([...direct].sort());
  const { signal } = new AbortController();
  const summaries = await opened.data.summaryArtifactDiscovery!(
    new LocalEvidenceReferenceRegistry(),
  );
  const found = await summaries.search({ query: '', limit: 20, signal });
  expect(found.items.map(item => item.id)).not.toContain('direct-summary');
}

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

/** An answer and a research result that belong to another conversation. */
async function saveElsewhere(f: Fixture) {
  await f.save('elsewhere', {
    sessionId: 'foreign',
    answer: savedAnswer,
    sources: [f.personal],
    citations: [f.personal.reference],
  });
  const research = createResearchArtifactStorage(f.db);
  await research.append(
    [
      {
        ...result([f.personal]),
        requestKey: 'elsewhere',
        originSession: 'foreign',
      },
    ],
    await research.currentGeneration(),
    undefined,
    { id: 'foreign', version: 0 },
  );
  const answer = generated(
    'generated_conversation',
    'elsewhere',
    'conversation_turn',
    await f.storage.read('elsewhere'),
  );
  const web = generated(
    'generated_research',
    'research-1',
    'research_web_explanation',
    await research.read(1),
  );
  await saveReportsOn(f, answer);
  await research.append(
    [{ ...result([answer]), requestKey: 'built' }],
    await research.currentGeneration(),
    undefined,
    { id: 'selected', version: 0 },
  );
  await f.save('web-answer', {
    answer: savedAnswer,
    sources: [web],
    citations: [web.reference],
  });
  await saveReviewedList(
    f,
    [],
    [
      {
        kind: 'generated_conversation',
        id: 'elsewhere',
        revision: answer.revision,
        type: 'conversation_turn',
      },
    ],
  );
}

async function expectKeptWithoutTheConversation(opened: Opened) {
  await expectReportsKept(opened);
  expect(await opened.conversation('web-answer')).toMatchObject({
    answer: savedAnswer,
  });
  // A rebuilt search index keeps the text and offers it to nobody.
  await opened.research.rebuildSearchIndex();
  expect(await opened.research.readSaved(2)).not.toBeNull();
  expect(await opened.research.read(2)).toBeNull();
  expect((await opened.research.search('', null, 10)).items).toEqual([]);
  for (const id of ['built-answer', 'web-answer'])
    expect(await opened.tapFirstSource(id)).toEqual({ status: 'missing' });
  await expectReviewedListKept(opened);
}

test('results saved outside a hidden conversation stay on display, and an undo opens them to new use', () =>
  withSavedReports(
    async f => {
      await saveElsewhere(f);
      await f.storage.hideSession('foreign', 0);
    },
    async opened => {
      await expectKeptWithoutTheConversation(opened);
      expect(await opened.records('elsewhere')).toBe('not listed');
      await opened.storage.undoHiddenSession('foreign', 1);
      expect(await opened.storage.read('built-answer')).not.toBeNull();
      expect(await opened.research.read(2)).not.toBeNull();
    },
  ));

test('deleting a conversation deletes the results saved in it and no others', () =>
  withSavedReports(
    async f => {
      await saveElsewhere(f);
      await f.storage.deleteSession('foreign');
    },
    async opened => {
      await expectKeptWithoutTheConversation(opened);
      expect(await opened.research.readSaved(1)).toBeNull();
      const { rows } = await opened.database.execute(
        "SELECT id FROM conversation_artifacts WHERE session_id = 'foreign' UNION ALL SELECT report_id FROM saved_report_source_edits WHERE report_id IN ('elsewhere', 'research-1')",
      );
      expect(rows).toEqual([]);
      await opened.storage.deleteSession('selected');
      const left = await opened.database.execute(
        'SELECT id FROM conversation_artifacts UNION ALL SELECT id FROM research_artifacts',
      );
      expect(left.rows).toEqual([]);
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
      await f.db.transaction(tx =>
        deletePreparedVisitQuestions(tx, appointmentId, ['other']),
      );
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
      for (const id of [...direct, 'second-answer'])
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
