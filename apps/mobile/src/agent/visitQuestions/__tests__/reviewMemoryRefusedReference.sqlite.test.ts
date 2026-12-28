import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { visitQuestionRemovalsSettled } from '../../../storage/visitQuestionRemovalLog';
import { refusals } from '../testSupport/refusedReferences';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../testSupport/reviewOverResults';
import {
  edited,
  everyRead,
  withReviewMemory,
} from '../testSupport/reviewMemoryScene';

test.each(Object.keys(refusals))(
  'only the question that rests on %s leaves the memory of the visit',
  async name => {
    const { cite, refuse } = refusals[name]!;
    await withReviewOverResults(async (s, f) => {
      const whole = await saveSecondQuestion(s, await cite(s, f));
      expect([whole.memoryStatus, s.errors]).toEqual(['saved', []]);
      expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
      const rows = await s.questionRows();

      await refuse(s, f);
      // A list that is being read meanwhile would be read again.
      await visitQuestionRemovalsSettled();
      const saved = await s.save(await s.reopen());
      // This status is what decides about the retry notice.
      expect([saved.memoryStatus, s.errors]).toEqual(['saved', []]);
      expect(await s.aiReads()).toEqual(everyRead('v0'));
      expect(await s.questionRows()).toEqual(rows);

      const next = await s.save(edited(await s.reopen(), 1));
      expect([next.memoryStatus, s.errors]).toEqual(['saved', []]);
      expect(await s.aiReads()).toEqual(everyRead('v1'));
      expect(await s.questionRows()).toContainEqual(rows[1]);
    });
  },
);

test('only the question over a removed version of a health period leaves the memory', async () => {
  await withReviewMemory('period', async s => {
    await saveSecondQuestion(s);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    const rows = await s.questionRows();
    // Earlier versions fenced a period this way when one of its records went.
    await s.database.execute(
      'INSERT INTO agent_memory_removed_sources SELECT dependency_id FROM visit_question_periods',
    );
    const saved = await s.save(await s.reopen());
    expect([saved.memoryStatus, s.errors]).toEqual(['saved', []]);
    expect(await s.aiReads()).toEqual(everyRead('v2'));
    expect(await s.questionRows()).toEqual(rows);
  });
});
