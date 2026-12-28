import './remoteConversationKeychain';
import { AppState } from 'react-native';
import {
  answersBefore,
  closingReasonNames,
  hasClosedTurn,
  places,
  shownAnswers,
  storedRows,
  turnText,
} from '../../../storage/testSupport/closedAnswers';
import type { ConversationSessions } from '../../../ragConversation/conversationSessionTypes';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import {
  conversationVoiceDependencies,
  type SelectionBinding,
} from '../../../voiceConversation/conversationVoiceDependencies';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  turnsIn,
  type SelectableModel,
} from './closedAnswerRoutes';

jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  ...jest.requireActual('../../../voiceSettings/voiceSettingsStore'),
  requireLocalVoiceProcessing: async () => true,
}));

const lookup = 'local-conversation-artifacts';
const question = '지난번에 말한 답을 다시 알려 주세요.';
/** The screen names the turns it shows, or names none after a restart. */
const ways = ['typed', 'typed after a restart', 'another', 'spoken'] as const;
type Way = (typeof ways)[number];
type Answers = Awaited<ReturnType<typeof answersBefore>>;

/** The person's questions to one selected model, with one sign-in. The model
 * asks the lookup tool for the earlier answers before it replies. */
async function questions(f: Answers, model: SelectableModel) {
  let lookedUp = false;
  const { bodies, restore, selection } = await selectSyntheticModel(
    model,
    body => {
      if (lookedUp || !body.includes(lookup)) return conversationAnswer;
      lookedUp = true;
      return { id: 'call_1', name: lookup, arguments: { query: 'ANSWER' } };
    },
  );
  const { sendRagMessage } = conversationServices(f);
  return {
    async ask(way: Way) {
      lookedUp = false;
      const from = bodies.length;
      const observer: RagConversationObserver = {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: {
          id: way === 'another' ? 'elsewhere' : 'selected',
          version: 0,
        },
        ...(way === 'typed after a restart' || way === 'another'
          ? {}
          : {
              retainedHistory: (await shownAnswers(f)).map(id => ({
                id,
                question: turnText(id).question,
              })),
            }),
      };
      const { signal } = new AbortController();
      if (way === 'spoken')
        await speak(
          (text, history, requestSignal, spoken) =>
            sendRagMessage(text, history, requestSignal, {
              ...observer,
              ...spoken,
            }),
          selection,
        );
      else await sendRagMessage(question, [], signal, observer);
      expect(lookedUp).toBe(true);
      expect(bodies.length - from).toBeGreaterThan(1);
      return bodies.slice(from);
    },
    end() {
      restore();
      jest.restoreAllMocks();
      f.close();
    },
  };
}

type Send = ReturnType<typeof conversationServices>['sendRagMessage'];
/** The local voice pipeline submits a finished transcript. */
async function speak(
  onSend: Send,
  { providerId, modelId }: { providerId: string; modelId: string },
) {
  AppState.currentState = 'active';
  const store = {
    getSnapshot: () => ({ activeId: 1, sessions: [{ id: 1, messages: [] }] }),
    photoDrafts: { get: () => ({ status: 'empty' }) },
    setEntryPrompt() {},
    sendOwnedPrompt: (
      _id: number,
      { spokenQuestion }: { spokenQuestion: string },
      run: Send,
    ) => ({
      completion: run(
        spokenQuestion,
        [],
        new AbortController().signal,
        {},
      ).then(() => ({ status: 'completed', answer: '' })),
      cancel() {},
    }),
  } as unknown as ConversationSessions;
  const value = { provider: { id: providerId }, modelId };
  const deps = conversationVoiceDependencies({
    latest: {
      current: {
        store,
        sessionId: 1,
        busy: false,
        photoPending: false,
        selectionRevision: 0,
        resolveSelectedAi: jest.fn(),
        onSend,
      },
    },
    selected: {
      current: {
        sessionId: 1,
        revision: 0,
        value,
      } as unknown as SelectionBinding,
    },
    owned: { current: null },
    native: {} as never,
  });
  await deps.submit(
    { sessionId: 1, providerId, turnId: 'spoken' },
    question,
    new AbortController().signal,
  );
}

const omittedMark = /priorDialogueOmitted\\*":true/u;
const omitted = (body: string) => omittedMark.test(body);

/** Each model takes long, so each test file runs some of them and the files run
 * beside each other. */
export const describeClosedAnswerRequests = (
  models: readonly SelectableModel[],
) =>
  describe.each(models)('%s', model => {
    test.each(ways)('an open conversation is sent as before: %s', async way => {
      const f = await answersBefore('cited research deleted');
      const { ask, end } = await questions(f, model);
      try {
        const bodies = await ask(way);
        expect(turnsIn(bodies[0]!, places)).toEqual(
          way === 'another' ? [] : places,
        );
        // The lookup returns all three, also the one that cites research.
        expect(turnsIn(bodies.at(-1)!, places)).toEqual(places);
        expect(bodies.some(omitted)).toBe(false);
      } finally {
        end();
      }
    });

    test.each(closingReasonNames)(
      '%s: no request holds the closed answer or its question',
      async reason => {
        const f = await answersBefore(reason);
        const { ask, end } = await questions(f, model);
        try {
          // The first question of a conversation stores the model it goes to.
          for (const way of ['typed', 'another'] as const) await ask(way);
          await f.closeNow();
          const shown = await shownAnswers(f);
          const stored = await storedRows(f.db);
          const leftOut = await hasClosedTurn(f.db, ['far']);
          for (const way of ways) {
            const bodies = await ask(way);
            expect([way, turnsIn(bodies.join(), places)]).toEqual([
              way,
              ['far'],
            ]);
            // The request says that turns of this conversation are left out.
            expect([way, omitted(bodies[0]!)]).toEqual([
              way,
              way !== 'another' && leftOut,
            ]);
          }
          expect(await shownAnswers(f)).toEqual(shown);
          expect(await storedRows(f.db)).toBe(stored);
        } finally {
          end();
        }
      },
    );
  });
