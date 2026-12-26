import '../testSupport/remoteConversationKeychain';
import type { answersBefore } from '../../../storage/testSupport/closedAnswers';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  answerId,
  answerText,
  deleteQuestions,
  named,
  opening,
  rewriteAnswer,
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

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Everything that was sent to the model, by way, after `change`. */
async function sentAfter(
  model: (typeof selectableModels)[number],
  change: (f: Fixture) => Promise<unknown>,
) {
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
    await change(f);
    const { sendRagMessage } = conversationServices(
      f as unknown as Awaited<ReturnType<typeof answersBefore>>,
      { loadStaleArtifacts: async () => [] },
    );
    const sent: string[] = [];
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
      expect(looked).toBe(true);
      expect(bodies.length).toBeGreaterThan(from);
      sent.push(bodies.slice(from).join('\n'));
    }
    return sent;
  } finally {
    restore();
    jest.restoreAllMocks();
    f.close();
  }
}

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
