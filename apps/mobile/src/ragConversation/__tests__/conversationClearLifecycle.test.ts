import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

test('clearing local data invalidates cached text and prevents late committed answers returning to the screen', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    let release!: () => void;
    let saved!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const committed = new Promise<void>(resolve => {
      saved = resolve;
    });
    let sequence = 0;
    const retention = createConversationSessionRetention({
      openStorage: async () => ({
        ...storage,
        async append(...args) {
          await storage.append(...args);
          saved();
          await gate;
        },
      }),
      createId: () => `id-${++sequence}`,
      now: () => '2026-10-05T00:00:00.000Z',
    });
    const store = createConversationSessions({ retention });
    store.setDraft(1, 'question');
    const running = store.send(
      1,
      async (_question, _history, signal, observer) => {
        await observer!.onRetentionCandidate!(
          {
            question: 'question',
            answer: 'answer',
            providerId: 'provider',
            modelId: 'model',
            sources: f.saved.sources,
            citations: [f.saved.sources[0]!.reference],
          },
          signal!,
        );
        return { status: 'answer', answer: 'answer', citations: [] };
      },
    );
    await committed;
    await f.repository.deleteAllLocalData();
    store.invalidateAll();
    release();
    await running;
    expect(JSON.stringify(store.getSnapshot())).not.toContain('question');
    expect(JSON.stringify(store.getSnapshot())).not.toContain('answer');
    expect(await storage.read('id-2')).toBeNull();
  } finally {
    f.close();
  }
});

test('disposing before acknowledging a committed hide keeps its data hidden and recoverable', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    let release!: () => void;
    let hidden!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const committed = new Promise<void>(resolve => {
      hidden = resolve;
    });
    let sequence = 0;
    // A stable archive facade ensures that loss of the live caller, not
    // replacement of the archive, is what prohibits physical finalization.
    const archive = {
      ...storage,
      async hideSession(...args: Parameters<typeof storage.hideSession>) {
        const version = await storage.hideSession(...args);
        hidden();
        await gate;
        return version;
      },
    };
    const retention = createConversationSessionRetention({
      openStorage: async () => archive,
      createId: () => `id-${++sequence}`,
      now: () => '2026-10-05T00:00:00.000Z',
    });
    const finalize = jest.spyOn(retention, 'finalize');
    const store = createConversationSessions({
      retention,
      restoreSession: async () => [],
    });
    store.setDraft(1, 'question');
    await store.send(1, async (_question, _history, signal, observer) => {
      await observer!.onRetentionCandidate!(
        {
          question: 'question',
          answer: 'answer',
          providerId: 'provider',
          modelId: 'model',
          sources: f.saved.sources,
          citations: [f.saved.sources[0]!.reference],
        },
        signal!,
      );
      return { status: 'answer', answer: 'answer', citations: [] };
    });
    const removing = store.remove(1);
    await committed;
    store.dispose();
    release();
    await removing;
    expect(finalize).not.toHaveBeenCalled();
    expect(
      (
        await f.database.execute(
          'SELECT id, hidden, version FROM conversation_artifact_sessions WHERE id = ?',
          ['id-1'],
        )
      ).rows,
    ).toEqual([{ id: 'id-1', hidden: 1, version: 1 }]);
    expect(await storage.read('id-2')).toBeNull();
    await expect(storage.undoHiddenSession('id-1', 1)).resolves.toBe(2);
    expect(await storage.read('id-2')).toMatchObject({
      question: 'question',
      answer: 'answer',
    });
  } finally {
    f.close();
  }
});
