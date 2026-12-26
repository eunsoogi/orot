import '../testSupport/remoteConversationKeychain';
import {
  answerText,
  deleteQuestions,
  named,
  rewriteAnswer,
} from '../../../storage/testSupport/visitAnswerWithFiveQuestions';
import { selectableModels } from '../testSupport/closedAnswerRoutes';
import { sentAfter } from '../testSupport/visitAnswerRequests';

test.each(selectableModels)(
  'a request to %s has the answer and none of the deleted text',
  async model => {
    const sent = await sentAfter(model, async f => {
      await deleteQuestions(f.db, 'q4');
      await deleteQuestions(f.db, 'q5');
    });
    for (const text of sent) {
      expect(text).toContain(answerText());
      expect(named(text)).not.toContain('MARKER-4');
      expect(named(text)).not.toContain('MARKER-5');
      expect(text).not.toContain('Opening that repeats');
    }
  },
);

test.each(selectableModels)(
  'a request to %s has nothing of an answer that was rewritten in another way',
  async model => {
    const sent = await sentAfter(model, f =>
      rewriteAnswer(
        f.db,
        "json_set(result_json, '$.answer', 'Rewritten answer text')",
      ),
    );
    for (const text of sent) {
      expect(text).not.toContain('Rewritten answer text');
      expect(text).not.toContain(answerText());
      expect(named(text)).toEqual([]);
    }
  },
);
