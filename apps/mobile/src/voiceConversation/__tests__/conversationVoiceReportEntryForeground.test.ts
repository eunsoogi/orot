import { AppState } from 'react-native';
import type { ConversationSender } from '../../ragConversation/conversationSessionTypes';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import {
  conversationEntryForSession,
  setConversationEntryForSession,
} from '../../ragConversation/useConversationEntryIntent';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import {
  conversationVoiceDependencies,
  type ConversationVoiceProps,
  type SelectionBinding,
} from '../conversationVoiceDependencies';
import type { ConversationSessions } from '../../ragConversation/conversationSessionTypes';

test.each(['active', 'background'] as const)(
  'keeps exact failed-report voice admission scoped to foreground (%s)',
  async phase => {
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: phase,
    });
    const signal = new AbortController();
    const draft = 'synthetic edited summary retry';
    const session = {
      id: 1,
      draft,
      messages: [{ id: 42, role: 'user', failed: true, content: draft }],
      requestActivity: { userMessageId: 42 },
    };
    const store = {
      getSnapshot: () => ({ activeId: 1, sessions: [session] }),
      photoDrafts: { get: () => ({ status: 'empty' }) },
      selectionEpoch: () => 0,
      setEntryPrompt: jest.fn(),
      sendOwnedPrompt: (
        _id: number,
        { spokenQuestion }: { spokenQuestion: string },
        sender: ConversationSender,
      ) => ({
        cancel: jest.fn(),
        completion: sender(spokenQuestion, [], signal.signal).then(() => ({
          status: 'completed',
          answer: 'ordinary',
        })),
      }),
    } as unknown as ConversationSessions;
    const entry = { intent: 'possibilities' as const, entryKey: 'report' };
    setConversationEntryForSession(store, 1, entry);
    await entryIntentSender(
      store,
      1,
      async () => ({ status: 'failure', kind: 'retrieval_failed' }),
      'composer',
    )(draft, []);
    // The failed report entry stays held until a voice turn releases it.
    expect(conversationEntryForSession(store, 1)).toBe(entry);
    let observer: RagConversationObserver | undefined;
    const onSend = jest.fn<
      ReturnType<ConversationScreenProps['onSend']>,
      Parameters<ConversationScreenProps['onSend']>
    >(async (_q, _h, _s, observed) => {
      observer = observed;
      if (phase === 'active')
        expect(observer?.modelTemplateAdmission?.current()).toBe(true);
      else expect(observer?.modelTemplateAdmission).toBeUndefined();
      return { status: 'answer' as const, answer: 'ordinary', citations: [] };
    });
    const selected = {
      current: {
        sessionId: 1,
        revision: 0,
        value: { provider: { id: 'p' }, modelId: 'm' },
      } as SelectionBinding | null,
    };
    const deps = conversationVoiceDependencies({
      latest: {
        current: {
          store,
          sessionId: 1,
          selectionRevision: 0,
          onSend,
        } as unknown as ConversationVoiceProps,
      },
      selected,
      native: {} as never,
      owned: { current: null },
      isSystemCallActive: () => phase === 'background',
    });
    if (phase === 'background') {
      await expect(
        deps.submit(
          { sessionId: 1, providerId: 'p', turnId: 'blocked' },
          'synthetic background voice',
          signal.signal,
        ),
      ).rejects.toThrow('Voice report action requires foreground ownership');
      expect(conversationEntryForSession(store, 1)).toBe(entry);
      expect(store.setEntryPrompt).not.toHaveBeenCalled();
      expect(onSend).not.toHaveBeenCalled();
      setConversationEntryForSession(store, 1, {
        intent: 'conversation',
        entryKey: 'ordinary',
      });
      await expect(
        deps.submit(
          { sessionId: 1, providerId: 'p', turnId: 'allowed' },
          'synthetic ordinary background voice',
          signal.signal,
        ),
      ).resolves.toBe('ordinary');
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(observer?.modelTemplateAdmission).toBeUndefined();
      return;
    }
    await expect(
      deps.submit(
        { sessionId: 1, providerId: 'p', turnId: 'one' },
        'synthetic ordinary',
        signal.signal,
      ),
    ).resolves.toBe('ordinary');
    expect(onSend.mock.calls[0]?.[4]).toEqual({
      intent: 'conversation',
      entryKey: 'report',
    });
    expect(observer).toMatchObject({
      inputOrigin: 'shortcut',
      expectedVoiceSelection: { providerId: 'p', modelId: 'm' },
      modelTemplateAdmission: { releasedVoiceReport: true },
    });
    setConversationEntryForSession(store, 1, { ...entry });
    expect(observer?.modelTemplateAdmission?.current()).toBe(false);
  },
);
