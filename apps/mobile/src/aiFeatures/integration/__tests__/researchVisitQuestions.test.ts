import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { saveQuestionOnResearch } from '../testSupport/savedQuestionOnResearch';

test('visit questions discover and save a research parent through the production route', async () => {
  await withMigratedDatabase(async db => {
    const { research, records, questionId } = await saveQuestionOnResearch(
      db.database,
    );
    const kept = await records.get('visit_question', questionId);
    await research.remove(1);
    expect(await records.get('visit_question', questionId)).toEqual(kept);
  });
});
