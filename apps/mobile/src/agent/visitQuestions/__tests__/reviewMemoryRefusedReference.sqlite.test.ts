import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import { visitQuestionRemovalsSettled } from '../../../storage/visitQuestionRemovalLog';
import { refusals } from '../testSupport/refusedReferences';
import {
  edited,
  everyRead,
  withReviewMemory,
  wording,
} from '../testSupport/reviewMemoryScene';

test.each(Object.keys(refusals))(
  'only the question that rests on %s leaves the memory of the visit',
  async name => {
    const { cite, refuse } = refusals[name]!;
    const directory = mkdtempSync(join(tmpdir(), 'refused-reference-'));
    const path = join(directory, 'records.sqlite');
    // The AI results and the review share one database file, as in the app.
    const f = await setup(path);
    try {
      await withReviewMemory(
        'excerpt',
        async s => {
          const cited = await cite(s, f);
          const { ids = [], ...sources } = cited as { ids?: string[] };
          // Its excerpt still exists, so only this reference is refused.
          await s.put({
            ...{ id: 'second', position: 2, questionText: wording(2) },
            ...{ evidenceSpanIds: ['source-b-span'], ...sources },
            ...s.over('source-b', ...ids),
          });
          const whole = await s.save(await s.reopen());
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
        },
        path,
      );
    } finally {
      f.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test('only the question over a removed version of a health period leaves the memory', async () => {
  await withReviewMemory('period', async s => {
    await s.put({
      ...{ id: 'second', position: 2, questionText: wording(2) },
      ...{ evidenceSpanIds: ['source-b-span'], ...s.over('source-b') },
    });
    await s.save(await s.reopen());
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
