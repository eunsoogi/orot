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

/** The caveats and lines that the app shows below the questions. */
const line = 'Synthetic line about a photo';
const visitQuestionGeneration = {
  version: 1,
  caveats: ['incomplete_coverage'],
  notices: [line],
};
test.each(selectableModels)(
  'a request to %s has none of the notes below the questions, also not of a rewritten answer',
  async model => {
    const send = (change: Parameters<typeof sentAfter>[1]) =>
      sentAfter(model, change, { visitQuestionGeneration });
    const reduced = await send(f => deleteQuestions(f.db, 'q4'));
    const rewritten = await send(f =>
      rewriteAnswer(
        f.db,
        "json_set(result_json, '$.visitQuestionGeneration.notices[0]', 'Edited line')",
      ),
    );
    for (const text of reduced) expect(text).toContain(answerText());
    for (const text of rewritten) {
      expect(text).not.toContain(answerText());
      expect(text).not.toContain('Edited line');
      expect(named(text)).toEqual([]);
    }
    for (const text of [...reduced, ...rewritten]) {
      expect(text).not.toContain(line);
      expect(text).not.toContain('visitQuestionGeneration');
    }
  },
);
