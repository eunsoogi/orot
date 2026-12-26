import './remoteConversationKeychain';
import type { answersBefore } from '../../../storage/testSupport/closedAnswers';
import type { ConversationArtifact } from '../../../storage/conversationArtifactTypes';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  answerId,
  opening,
  saveVisitAnswer,
} from '../../../storage/testSupport/visitAnswerWithFiveQuestions';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  type SelectableModel,
} from './closedAnswerRoutes';

const lookup = 'local-conversation-artifacts';
const wanted = 'Synthetic request';
/** The next message in the same conversation, the same after a restart, and a
 * message in another conversation, whose model looks up the saved answers. */
const ways = ['typed', 'restart', 'another'] as const;

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Everything that was sent to the model, by way, after `change`. */
export async function sentAfter(
  model: SelectableModel,
  change: (f: Fixture) => Promise<unknown>,
  fields: Partial<ConversationArtifact> = {},
) {
  const question = fields.question ?? wanted;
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
    await saveVisitAnswer(f, {
      question: wanted,
      initialResponse: opening,
      ...fields,
    });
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
          ? { retainedHistory: [{ id: answerId, question }] }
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
