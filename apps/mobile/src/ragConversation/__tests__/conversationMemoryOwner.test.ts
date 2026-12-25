import type { RagConversationObserver } from '../conversationObserver';
import type { ContinuousConversationStore } from '../conversationSelectionReady';
import type { ConversationSessionOptions } from '../conversationSessionTypes';
import { captureConversationMemoryOwner } from '../conversationTemplateOwner';

const model = { providerId: 'synthetic', modelId: 'synthetic' };

/** One send whose saved conversation, model and refresh state can change. */
function send(proved = true) {
  const state = {
    lease: { id: 'synthetic-conversation', version: 3 },
    sameChoice: true,
    leaseRefreshRequired: false,
  };
  const store = {
    getSnapshot: () => ({
      activeId: 1,
      sessions: [{ id: 1, leaseRefreshRequired: state.leaseRefreshRequired }],
    }),
  } as unknown as ContinuousConversationStore;
  const options = {
    retention: { activeLease: () => state.lease },
    captureTemplateSelection: () =>
      proved
        ? {
            current: () => false,
            sameChoice: () => state.sameChoice,
            recheckOwner: async () => false,
          }
        : undefined,
  } as unknown as ConversationSessionOptions;
  const observer = {
    retentionSession: { ...state.lease },
    retentionRequestId: 'synthetic-request',
  } as RagConversationObserver;
  return {
    state,
    owned: captureConversationMemoryOwner(store, options, model, observer),
  };
}

test('a later check of the same model does not end the owner', () => {
  expect(send().owned()).toBe(true);
});

test('an owner that cannot be proved never counts', () => {
  expect(send(false).owned()).toBe(false);
});

test.each([
  ['the model or account changed', { sameChoice: false }],
  [
    'the saved conversation has a new version',
    { lease: { id: 'synthetic-conversation', version: 4 } },
  ],
  [
    'another saved conversation is attached',
    { lease: { id: 'synthetic-other', version: 3 } },
  ],
  ['the conversation has to be read again', { leaseRefreshRequired: true }],
])('the owner ends when %s', (_, change) => {
  const { state, owned } = send();
  Object.assign(state, change);
  expect(owned()).toBe(false);
});
