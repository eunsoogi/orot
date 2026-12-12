import {
  entryIntentSender,
  sendExplicitHealthSummaryQuickPrompt,
} from '../entryIntentSender';
import type { ConversationSessions } from '../conversationSessions';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { setConversationEntryForSession } from '../useConversationEntryIntent';

test('a retained Summary choice cannot give the generic or voice sender new diagnostics', async () => {
  const controller = new AbortController();
  let activeId = 1;
  const quick = jest.fn<
    ReturnType<ConversationSessions['sendQuickPrompt']>,
    Parameters<ConversationSessions['sendQuickPrompt']>
  >(async (_id, question, sender) => {
    await sender(question, [], controller.signal);
  });
  const store = {
    getSnapshot: () => ({ activeId, sessions: [] }),
    sendQuickPrompt: quick,
  } as unknown as ConversationSessions;
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async () => ({ status: 'failure', kind: 'provider_unavailable' }));
  setConversationEntryForSession(store, 1, {
    intent: 'health-summary',
    entryKey: 'conversation-choice:1',
  });
  await entryIntentSender(store, 1, send)(
    'Synthetic retained choice',
    [],
    controller.signal,
  );
  expect(
    send.mock.calls[0][3]?.explicitHealthSummaryDiagnosticShortcut,
  ).toBeUndefined();

  await sendExplicitHealthSummaryQuickPrompt(
    store,
    1,
    'Synthetic button',
    send,
  );
  expect(quick).toHaveBeenCalledTimes(1);
  const owner = send.mock.calls[1][3]?.explicitHealthSummaryDiagnosticShortcut;
  expect(owner?.()).toBe(true);
  activeId = 2;
  expect(owner?.()).toBe(false);
  activeId = 1;
  expect(owner?.()).toBe(false);
  controller.abort();
  expect(owner?.()).toBe(false);
});

test('a held same-session action cannot reuse its retired report epoch', async () => {
  const controller = new AbortController();
  let reportEpoch = 1;
  const acquiredEpoch = reportEpoch;
  let release = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  const store = {
    getSnapshot: () => ({ activeId: 1, sessions: [] }),
    async sendQuickPrompt(
      _id: number,
      question: string,
      sender: Parameters<ConversationSessions['sendQuickPrompt']>[2],
    ) {
      await sender(question, [], controller.signal);
    },
  } as unknown as ConversationSessions;
  const checked = jest.fn();
  const send: ConversationScreenProps['onSend'] = async (
    _question,
    _history,
    _signal,
    observer,
  ) => {
    checked(observer?.explicitHealthSummaryDiagnosticShortcut?.());
    await held;
    checked(observer?.explicitHealthSummaryDiagnosticShortcut?.());
    return { status: 'failure', kind: 'provider_unavailable' };
  };
  setConversationEntryForSession(store, 1, {
    intent: 'health-summary',
    entryKey: 'conversation-choice:1',
  });
  const completion = sendExplicitHealthSummaryQuickPrompt(
    store,
    1,
    'Synthetic button',
    send,
    () => reportEpoch === acquiredEpoch,
  );
  expect(checked.mock.calls).toEqual([[true]]);
  reportEpoch++;
  release();
  await completion;
  expect(checked.mock.calls).toEqual([[true], [false]]);
});
