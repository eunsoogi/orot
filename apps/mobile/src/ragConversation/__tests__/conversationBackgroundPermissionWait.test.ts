import { t } from '../../i18n';
import { createConversationSessions } from '../conversationSessions';
import { setup } from '../testSupport/continuousSessionFixture';
import { allowWarmConversationSender } from '../warmConversationSender';

const question = 'Synthetic question';

const turn = () => new Promise<void>(resolve => setImmediate(() => resolve()));

/** A checked question that waits for the answer about background time. */
async function waitingQuestion() {
  const f = await setup();
  const answer = Promise.withResolvers<boolean>();
  const lookup = jest.fn(f.options.continuousSession);
  let phase: 'active' | 'background' = 'active';
  let sameCheck = true;
  const store = createConversationSessions({
    ...f.options,
    continuousSession: lookup,
    useProtectedPromptHistory: true,
    captureWarmExecution: () => () => sameCheck,
    prepareWarmSend: async () => ({
      current: () => true,
      recheckOwner: async () => true,
    }),
    execution: {
      currentPhase: () => phase,
      begin: async () => true,
      beginPreparation: () => answer.promise,
      end: jest.fn(),
      work: jest.fn(),
      isActive: async () => true,
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
    },
  });
  await store.synchronizeModel();
  const id = store.getSnapshot().activeId;
  const session = () =>
    store.getSnapshot().sessions.find(item => item.id === id)!;
  store.setDraft(id, question);
  const sender = jest.fn(async () => ({ status: 'unavailable' as const }));
  const sent = store.send(id, allowWarmConversationSender(sender));
  await turn();
  expect(session().preparingSend).toBe(true);
  return {
    ...{ store, id, session, sender, lookup },
    /** The app is left before iOS gives background time. */
    leaveApp() {
      phase = 'background';
    },
    /** The model is checked again, which ends the fast route. */
    checkAgain() {
      sameCheck = false;
      store.setEntryPrompt(id, undefined);
    },
    async answered(granted: boolean) {
      answer.resolve(granted);
      await sent;
    },
    answer,
    sent,
    close() {
      store.dispose();
      f.close();
    },
  };
}
const notSent = t('ragConversation.preflight.failed');

test('a question goes out once when the app was left before any background time', async () => {
  const f = await waitingQuestion();
  f.leaveApp();
  await f.answered(false);
  expect(f.sender).toHaveBeenCalledTimes(1);
  expect(f.session().messages[0]).toMatchObject({ content: question });
  f.close();
});

test('Stop stays quiet, also when the app is left afterwards', async () => {
  const f = await waitingQuestion();
  f.store.cancel(f.id);
  f.leaveApp();
  await f.answered(false);
  expect(f.session()).toMatchObject({ draft: question, preparingSend: false });
  expect(f.session().error).toBeFalsy();
  expect(f.sender).not.toHaveBeenCalled();
  f.close();
});

test('a new check of the model repeats the full check before the request', async () => {
  const f = await waitingQuestion();
  const before = f.lookup.mock.calls.length;
  f.checkAgain();
  await f.answered(true);
  expect(f.lookup).toHaveBeenCalledTimes(before + 1);
  expect(f.sender).toHaveBeenCalledTimes(1);
  f.close();
});

test('a full check that another one replaces says that nothing was sent', async () => {
  const f = await waitingQuestion();
  f.checkAgain();
  f.lookup.mockImplementationOnce(
    signal =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('replaced')));
      }),
  );
  f.answer.resolve(true);
  await turn();
  await f.store.synchronizeModel(true);
  await f.sent;
  expect(f.session()).toMatchObject({ draft: question, error: notSent });
  expect(f.sender).not.toHaveBeenCalled();
  f.close();
});
