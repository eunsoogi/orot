import '../../../test-support/mocks/conversationExecution';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import {
  expectReportsKept,
  saveReportsOn,
} from '../testSupport/reportsBuiltOnResult';
import {
  expectReviewedListKept,
  saveReviewedList,
} from '../testSupport/reviewedListOverSources';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import {
  generated,
  result,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';

type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];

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
