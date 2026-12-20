import { deferred, gate } from '../../../test-support/deferred';
import '../testSupport/mockSelectedFileAuthorization';
import '../testSupport/mockLocalConversationFileAttachment';
import { appleFoundationModelsProvider } from '../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { dispatchConversationFileSend } from '../dispatchConversationFileSend';
import { dispatchLocalConversationFileSend } from '../dispatchLocalConversationFileSend';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRequests } from '../conversationSessionRequests';
import { conversationDispatch } from '../conversationDispatch';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { consumeVerifiedLocalFileText } from '../conversationFileNativeModule';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
const receipt = {
  id: 'receipt',
  mediaType: 'application/pdf',
  byteCount: 100,
} as const;
const original = 'Read this exact attachment.';
const signal = new AbortController().signal;
const isCurrent = () => true;
const subscribe = () => () => {};
const selected = {
  status: 'ready',
  provider: appleFoundationModelsProvider,
  modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  recipient: 'on-device',
  remoteProcessing: false,
  selection: {
    providerId: appleFoundationModelsProvider.id,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  },
  option: {
    provider: appleFoundationModelsProvider,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    displayName: 'Apple',
    privacyBoundary: 'on-device',
    availability: { status: 'available' },
  },
  onDeviceSelectionWitness: { isCurrent, subscribe },
} satisfies Extract<SelectedAiResolution, { status: 'ready' }>;

beforeEach(() => {
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async current => current?.() ?? true);
  jest
    .mocked(consumeVerifiedLocalFileText)
    .mockReset()
    .mockResolvedValue({ status: 'unreadable' });
});
function requestedGate() {
  const { resolve: enter, promise: entered } = deferred();
  return { enter, entered, ...gate() };
}

test.each([
  ['new text', ['A different question']],
  ['same trim', [original + '  ']],
  ['edit away and back', ['A different question', original]],
  ['unchanged control', []],
])(
  'provider authorization preserves %s and consumes only its original tap',
  async (_description, edits) => {
    const store = createConversationSessions();
    const id = store.getSnapshot().activeId;
    const onConsumed = jest.fn();
    const send = jest.fn();
    const authorization = requestedGate();
    try {
      store.setDraft(id, original);
      const work = dispatchConversationFileSend({
        store,
        id,
        receipt,
        signal,
        isCurrent,
        onConsumed,
        send,
        draftKey: 'draft',
        selectedLabel: 'PDF',
        ports: {
          authorization: async () => {
            authorization.enter();
            await authorization.wait;
            return { selected, current: isCurrent, subscribe };
          },
          grant: jest.fn(),
          confirm: jest.fn(),
        },
      });
      await authorization.entered;
      edits.forEach(edit => store.setDraft(id, edit));
      authorization.release();
      await expect(work).resolves.toEqual({
        status: edits.length ? 'cancelled' : 'unreadable',
      });
      expect(consumeVerifiedLocalFileText).toHaveBeenCalledTimes(
        edits.length ? 0 : 1,
      );
      expect(onConsumed).toHaveBeenCalledTimes(edits.length ? 0 : 1);
      expect(send).not.toHaveBeenCalled();
      expect(store.getSnapshot().sessions[0]?.draft).toBe(
        edits.at(-1) ?? original,
      );
    } finally {
      store.dispose();
    }
  },
);

test.each([
  [original, ['New question']],
  [original, [original + '  ']],
  [original, ['New question', original]],
  ['', ['New blank-file question']],
  [original, []],
  ['', []],
])(
  'stock model/history preflight vetoes a different draft even when it trims to the same question: %#',
  async (initial, edits) => {
    const base = createConversationSessions();
    const initialState = base.getSnapshot();
    const id = initialState.activeId;
    let session = { ...initialState.sessions[0]!, draft: initial };
    const beforeSend = requestedGate();
    const onConsumed = jest.fn();
    const send = jest.fn();
    const find = () => session;
    const update: Parameters<typeof createConversationSessionRequests>[1] = (
      _id,
      change,
    ) => {
      session = { ...session, ...change };
    };
    const requests = createConversationSessionRequests(
      find,
      update,
      () => 'session',
    );
    const dispatch = conversationDispatch({
      requests,
      find,
      update,
      photoDrafts: base.photoDrafts,
      current: isCurrent,
      disposed: () => false,
      beforeSend: async () => {
        beforeSend.enter();
        await beforeSend.wait;
        return true;
      },
    });
    const store = {
      ...base,
      getSnapshot: () => ({ ...initialState, sessions: [session] }),
      send: dispatch.send,
      sendPrompt: dispatch.sendPrompt,
    };
    try {
      const work = dispatchLocalConversationFileSend({
        store,
        id,
        receipt,
        signal,
        isCurrent,
        onConsumed,
        send,
        draftKey: 'draft',
        selectedLabel: 'PDF',
        draft: { text: initial, editRevision: session.draftEditRevision ?? 0 },
        currentRoute: isCurrent,
        subscribeRoute: subscribe,
      });
      await beforeSend.entered;
      edits.forEach(text => {
        update(id, {
          draft: text,
          draftEditRevision: (session.draftEditRevision ?? 0) + 1,
        });
      });
      beforeSend.release();
      await expect(work).resolves.toEqual({
        status: edits.length ? 'cancelled' : 'unreadable',
      });
      expect(consumeVerifiedLocalFileText).toHaveBeenCalledTimes(
        edits.length ? 0 : 1,
      );
      expect(onConsumed).toHaveBeenCalledTimes(edits.length ? 0 : 1);
      expect(send).not.toHaveBeenCalled();
      expect(session.draft).toBe(edits.at(-1) ?? initial);
      expect(session.messages).toEqual([]);
    } finally {
      requests.dispose();
      base.dispose();
    }
  },
);

test('an older cancelled native worker cannot consume the replacement staged receipt', async () => {
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  const onConsumed = jest.fn();
  const send = jest.fn(async () => ({
    status: 'answer' as const,
    answer: 'Read replacement.',
    citations: [],
  }));
  const native = jest.mocked(consumeVerifiedLocalFileText);
  native.mockResolvedValueOnce({ status: 'busy' }).mockResolvedValueOnce({
    status: 'available',
    contentHash: 'sha256:' + 'a'.repeat(64),
    sections: [{ text: 'Replacement', pageNumber: 1 }],
  });
  store.setDraft(id, original);
  const run = () =>
    dispatchLocalConversationFileSend({
      store,
      id,
      receipt,
      signal,
      isCurrent,
      onConsumed,
      send,
      draftKey: 'draft',
      selectedLabel: 'PDF',
      draft: {
        text: original,
        editRevision: store.getSnapshot().sessions[0]?.draftEditRevision ?? 0,
      },
      currentRoute: isCurrent,
      subscribeRoute: subscribe,
    });
  try {
    await expect(run()).resolves.toEqual({ status: 'busy' });
    expect(onConsumed).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(store.getSnapshot().sessions[0]?.draft).toBe(original);
    await expect(run()).resolves.toEqual({
      status: 'answer',
      text: 'Read replacement.',
    });
    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    store.dispose();
  }
});
