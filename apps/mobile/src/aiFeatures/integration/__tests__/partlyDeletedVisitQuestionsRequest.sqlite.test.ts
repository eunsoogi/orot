import '../testSupport/remoteConversationKeychain';
import type { answersBefore } from '../../../storage/testSupport/closedAnswers';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  answerId,
  answerText,
  deleteQuestions,
  named,
  opening,
  saveVisitAnswer,
} from '../../../storage/testSupport/visitAnswerWithFiveQuestions';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  selectableModels,
} from '../testSupport/closedAnswerRoutes';

const lookup = 'local-conversation-artifacts';
const wanted = 'Synthetic request';
/** The next message in the same conversation, the same after a restart, and a
 * message in another conversation, whose model looks up the saved answers. */
const ways = ['typed', 'restart', 'another'] as const;

test.each(selectableModels)(
  'a request to %s has the answer and none of the deleted text',
  async model => {
    const f = await setup();
    await f.storage.createSession(
      'elsewhere',
      await f.storage.currentGeneration(),
    );
    let looked = false;
    const { bodies, restore } = await selectSyntheticModel(model, body => {
      if (looked || !body.includes(lookup)) return conversationAnswer;
      looked = true;
      return { id: 'call_1', name: lookup, arguments: { query: wanted } };
    });
    try {
      await saveVisitAnswer(f, { initialResponse: opening });
      await deleteQuestions(f.db, 'q4');
      await deleteQuestions(f.db, 'q5');
      const { sendRagMessage } = conversationServices(
        f as unknown as Awaited<ReturnType<typeof answersBefore>>,
        { loadStaleArtifacts: async () => [] },
      );
      for (const way of ways) {
        looked = way !== 'another';
        const from = bodies.length;
        await sendRagMessage('고마워요.', [], new AbortController().signal, {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: {
            id: way === 'another' ? 'elsewhere' : 'selected',
            version: 0,
          },
          ...(way === 'typed'
            ? { retainedHistory: [{ id: answerId, question: wanted }] }
            : {}),
        });
        const sent = bodies.slice(from).join('\n');
        expect(looked).toBe(true);
        expect(sent).toContain(answerText());
        expect(named(sent)).not.toContain('MARKER-4');
        expect(named(sent)).not.toContain('MARKER-5');
        expect(sent).not.toContain('Opening that repeats');
      }
    } finally {
      restore();
      jest.restoreAllMocks();
      f.close();
    }
  },
);
