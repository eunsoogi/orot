import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { readClosedToModelUse } from '../../../storage/closedToModelUse';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import {
  closingReasonNames,
  closingReasons,
  type Place,
  type Reason,
} from '../../../storage/testSupport/closingReasons';
import { launch } from '../../../storage/testSupport/deletedMemoryText';
import { generated } from '../../../storage/testSupport/savedResearchOverOneRecord';
import { visitQuestionRemovalsSettled } from '../../../storage/visitQuestionRemovalLog';
import { refusals, type Results } from '../testSupport/refusedReferences';
import {
  everyRead,
  listedMemories,
  pastRecord,
  type ReviewMemoryScene,
} from '../testSupport/reviewMemoryScene';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../testSupport/reviewOverResults';

/** The memory of both questions leaves AI use without a new save and without a
 * restart, stays listed with its text, and the questions stay as they were. */
async function expectWithdrawn(
  s: ReviewMemoryScene,
  path: string,
  close: () => Promise<unknown>,
) {
  expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
  const [rows, stored] = [await s.questionRows(), await s.stored()];
  const kept = await s.capture();
  await close();
  await visitQuestionRemovalsSettled();
  expect(await s.reusable(kept)).toBe(false);
  expect(await s.aiReads()).toEqual(everyRead());
  const listed = await s.listed();
  expect(listed).toContainEqual(pastRecord('v0,v2'));
  expect(listed.filter(row => row.usable)).toEqual([]);
  expect(await s.stored()).toEqual(stored);
  expect(await s.questionRows()).toEqual(rows);

  const reopened = createHealthEvidenceTestDatabase(path);
  try {
    const database = guardedNativeDatabase(reopened.database);
    await launch(database);
    expect(await listedMemories(database)).toEqual(listed);
  } finally {
    reopened.close();
  }
}

test.each(Object.keys(refusals))(
  'the memory of a visit goes out of use at once with %s',
  name =>
    withReviewOverResults(async (s, f, path) => {
      const { cite, refuse } = refusals[name]!;
      await saveSecondQuestion(s, await cite(s, f));
      await expectWithdrawn(s, path, () => refuse(s, f));
    }),
);

const answer = 'answer' as Place;
test.each(closingReasonNames)(
  'the memory of a visit goes out of use with the answer behind it: %s',
  name => {
    const reason: Reason = closingReasons[name];
    // The visit adds a record to the period that some of these answers cite.
    const prepare = async (f: Results) => {
      const sources = reason.source ? [await reason.source(f)] : [];
      if (reason.base) await f.save('base', {});
      await f.save(answer, {
        sources,
        citations: sources.map(source => source.reference),
      });
      if (reason.base)
        await f.db.execute(
          "INSERT OR IGNORE INTO conversation_artifact_sources VALUES ('answer', 'generated_conversation', 'base')",
        );
    };
    return withReviewOverResults(
      async (s, f, path) => {
        const { kind, id, revision } = generated(
          'generated_conversation',
          answer,
          'conversation_turn',
          await f.storage.read(answer),
        );
        await saveSecondQuestion(s, {
          generatedArtifactSources: [
            { kind, id, revision, type: 'conversation_turn' },
          ],
        });
        await expectWithdrawn(s, path, () => reason.close(f, answer));
        expect((await readClosedToModelUse(f.db, [answer])).size).toBe(1);
      },
      { prepare },
    );
  },
);

test('the memory does not return when the deletion of the conversation is undone', () =>
  withReviewOverResults(async (s, f) => {
    await saveSecondQuestion(
      s,
      await refusals['an AI answer that was deleted']!.cite(s, f),
    );
    // Nothing reads the memory between the deletion and its undo.
    await f.storage.hideSession('selected', 0);
    await f.storage.undoHiddenSession('selected', 1);
    await visitQuestionRemovalsSettled();
    expect((await readClosedToModelUse(f.db, [answer])).size).toBe(0);
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
    // The next save writes a memory of the same questions again.
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
  }));
