import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { readClosedToModelUse } from '../closedToModelUse';
import {
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import {
  answerId as id,
  deleteQuestions,
  placesOf,
  questionText,
  saveVisitAnswer,
  visitAnswerSource,
} from '../testSupport/visitAnswerWithFiveQuestions';

/** A later answer is not searched or changed. This shows what it keeps when it
 * repeated a question that is deleted afterwards. */
test('a later answer that quoted a deleted question keeps and shows its own text', () =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f);
      const source = await visitAnswerSource(f);
      await f.save('later', {
        answer: `You could ask: ${questionText('q4')}`,
        sources: [source],
        citations: [source.reference],
      });
      await f.save('only-dialogue', {
        answer: `Again: ${questionText('q4')}`,
        historicalDialogueParents: [{ id, createdAt: savedAt }],
      });
      await deleteQuestions(f.db, 'q4');
    },
    async opened => {
      expect(await placesOf(opened.database, /MARKER-4/)).toEqual([
        'conversation_artifacts.result_json',
      ]);
      const { rows } = await opened.database.execute(
        "SELECT id FROM conversation_artifacts WHERE result_json LIKE '%MARKER-4%' ORDER BY id",
      );
      expect(rows).toEqual([{ id: 'later' }, { id: 'only-dialogue' }]);
      expect(await opened.conversation('later')).toMatchObject({
        answer: `You could ask: ${questionText('q4')}`,
      });
      expect(await opened.conversation('only-dialogue')).toMatchObject({
        answer: `Again: ${questionText('q4')}`,
      });
      // Shown to the person only: neither goes to a model any more.
      expect(
        [
          ...(await readClosedToModelUse(opened.database, [
            'later',
            'only-dialogue',
          ])),
        ].sort(),
      ).toEqual(['later', 'only-dialogue']);
    },
  ));
