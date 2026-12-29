import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import '../testSupport/mockLocalConversationFileAttachment';
import type { ConversationFileReceipt } from '../conversationFileNativeModule';
import { runConversationFileTurn } from '../runConversationFileTurn';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { currentConversationMessages } from '../currentConversationMessages';
import { createConversationSessions } from '../conversationSessions';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { onDeviceFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { consumeVerifiedLocalFileText } from '../conversationFileNativeModule';
const receipt = {
  id: 'receipt',
  mediaType: 'application/pdf',
  byteCount: 100,
} as const satisfies ConversationFileReceipt;
const route = { selected: onDeviceFileSelection, subscribe: () => () => {} };
const contents = {
  status: 'available' as const,
  contentHash: 'sha256:' + 'a'.repeat(64),
  sections: [{ text: 'Selected document from page 1', pageNumber: 1 }],
};
function fixture(
  retention?: ReturnType<typeof createConversationSessionRetention>,
) {
  const store = createConversationSessions({ retention });
  const id = store.getSnapshot().activeId;
  store.setDraft(id, 'Read the attached document.');
  const controller = new AbortController();
  let routeCurrent = true;
  let protectedData = true;
  const native = jest.mocked(consumeVerifiedLocalFileText);
  const protection = jest.fn(
    async (current?: () => boolean) => (current?.() ?? true) && protectedData,
  );
  jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(protection);
  native.mockReset().mockResolvedValue(contents);
  const onConsumed = jest.fn();
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async () => ({
    status: 'answer' as const,
    answer: 'Local document answer.',
    citations: [],
  }));
  return {
    native,
    send,
    store,
    id,
    dismiss: () => controller.abort(),
    onConsumed,
    lock: () => {
      protectedData = false;
    },
    changeModel: () => {
      routeCurrent = false;
    },
    run: () => {
      const { draft: text, draftEditRevision: editRevision = 0 } =
        store.getSnapshot().sessions[0]!;
      return runConversationFileTurn({
        store,
        id,
        receipt,
        draftKey: 'draft',
        draft: { text, editRevision },
        selectedLabel: 'PDF',
        signal: controller.signal,
        isCurrent: () => true,
        onConsumed,
        send,
        route: { ...route, current: () => routeCurrent },
      });
    },
  };
}
test('one explicit send gives only owned text to the shared Conversation sender', async () => {
  const f = fixture();
  try {
    expect(f.native).not.toHaveBeenCalled();
    await expect(f.run()).resolves.toEqual({
      status: 'answer',
      text: 'Local document answer.',
    });
    expect(f.native).toHaveBeenCalledTimes(1);
    expect(f.native).toHaveBeenCalledWith(
      'draft',
      receipt,
      expect.objectContaining({ aborted: false }),
    );
    expect(f.onConsumed).toHaveBeenCalledTimes(1);
    expect(f.send).toHaveBeenCalledTimes(1);
    const [question, , , observer] = f.send.mock.calls[0]!;
    expect(question).toBe('Read the attached document.');
    expect(observer?.inputOrigin).toBe('composer');
    expect(observer?.selectedLocalFile?.contentHash).toBe(contents.contentHash);
    expect(observer?.selectedLocalFile?.sections).toEqual(contents.sections);
    const current = f.store.getSnapshot().sessions[0]!;
    expect(current.messages).toEqual([]);
    expect(
      currentConversationMessages(current).map(message => message.content),
    ).toEqual(['Read the attached document.', 'Local document answer.']);
  } finally {
    f.store.dispose();
  }
});

// The read used the file up, so a changed model asks to choose it again.
test.each([
  ['locked', 'cancelled'],
  ['changed', 'unavailable'],
  ['unreadable', 'unreadable'],
] as const)('does not dispatch a %s file', async (condition, status) => {
  const f = fixture();
  try {
    f.native.mockImplementationOnce(async () => {
      if (condition === 'locked') f.lock();
      if (condition === 'changed') f.changeModel();
      return condition === 'unreadable' ? { status: 'unreadable' } : contents;
    });
    await expect(f.run()).resolves.toEqual({
      status,
    });
    expect(f.send).not.toHaveBeenCalled();
  } finally {
    f.store.dispose();
  }
});

test.each(['cancel', 'blank-veto'])(
  'preflight %s never reads a staged file or rewrites the draft',
  async mode => {
    const f = fixture();
    try {
      if (mode === 'cancel') f.dismiss();
      else {
        f.store.setDraft(f.id, '');
        jest.spyOn(f.store, 'sendPrompt').mockResolvedValueOnce(undefined);
      }
      await expect(f.run()).resolves.toEqual({ status: 'cancelled' });
      expect(f.native).not.toHaveBeenCalled();
      expect(f.onConsumed).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
      expect(f.store.getSnapshot().sessions[0]?.draft).toBe(
        mode === 'cancel' ? 'Read the attached document.' : '',
      );
    } finally {
      f.store.dispose();
    }
  },
);

test('manual Stop during extraction cannot send or display late file text', async () => {
  const f = fixture();
  let release!: () => void;
  let reading!: () => void;
  const started = new Promise<void>(resolve => {
    reading = resolve;
  });
  f.native.mockImplementationOnce(async () => {
    reading();
    await new Promise<void>(resolve => {
      release = resolve;
    });
    return contents;
  });
  try {
    const pending = f.run();
    await started;
    f.store.cancel(f.id);
    release();
    await expect(pending).resolves.toEqual({ status: 'cancelled' });
    expect(f.send).not.toHaveBeenCalled();
    expect(
      f.store.getSnapshot().sessions[0]?.currentDisplayMessages,
    ).toBeUndefined();
  } finally {
    f.store.dispose();
  }
});

test.each([
  // The workflow offers only an answer it validated for saving.
  'unoffered answer',
  'no_evidence',
  'insufficient',
  'technical',
  'invalid',
  'stop',
] as const)(
  'a %s local file turn never becomes a SQLite request, replay row or remote history',
  async kind => {
    await withMigratedDatabase(async connection => {
      const storage = createConversationArtifactStorage(connection.database);
      const startRequest = jest.spyOn(storage, 'startRequest');
      const append = jest.spyOn(storage, 'append');
      const retention = createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => 'unused-local-file-id',
        now: () => '2035-01-01T00:00:00.000Z',
      });
      const f = fixture(retention);
      try {
        if (kind === 'no_evidence')
          f.send.mockResolvedValueOnce({ status: kind });
        if (kind === 'insufficient')
          f.send.mockResolvedValueOnce({ status: kind });
        if (kind === 'technical')
          f.send.mockResolvedValueOnce({
            status: 'failure',
            kind: 'provider_internal',
          });
        if (kind === 'invalid')
          f.native.mockResolvedValueOnce({ status: 'unreadable' });
        if (kind === 'stop')
          f.native.mockImplementationOnce(async () => {
            f.store.cancel(f.id);
            return contents;
          });
        await f.run();
        if (kind === 'technical' || kind === 'invalid' || kind === 'stop')
          expect(f.store.getSnapshot().sessions[0]?.draft).toBe(
            'Read the attached document.',
          );
        expect(startRequest).not.toHaveBeenCalled();
        expect(append).not.toHaveBeenCalled();
        expect(await storage.listCompletionIdentities()).toEqual([]);
        const resumable = await storage.listInterruptedRequests(
          'unused-local-file-id',
          0,
        );
        expect(resumable).toEqual([]);
        expect(f.store.getSnapshot().sessions[0]?.messages).toEqual([]);
        const later = jest.fn(async () => ({ status: 'unavailable' as const }));
        f.store.setDraft(f.id, 'Next question');
        await f.store.send(f.id, later);
        expect(later).toHaveBeenCalledTimes(1);
        const transmitted = JSON.stringify(later.mock.calls);
        expect(transmitted).not.toContain('Read the attached document.');
        expect(transmitted).not.toContain('Local document answer');
        expect(transmitted).not.toContain('Selected document from page 1');
      } finally {
        f.store.dispose();
      }
    });
  },
);
