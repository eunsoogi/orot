import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createConversationRetentionRemoval } from '../../ragConversation/conversationRetentionRemoval';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationRetentionSlot } from '../../ragConversation/conversationSessionTurns';

test('an exact hidden revision does not authorize a replacement archive owner with the same restored identity', async () => {
  const previous = await healthContextFixture();
  const replacement = await healthContextFixture();
  try {
    const a = createConversationArtifactStorage(previous.database);
    const b = createConversationArtifactStorage(replacement.database);
    const session = 'synthetic-restored-conversation';
    expect(await a.currentGeneration()).toBe(await b.currentGeneration());
    await a.createSession(session, await a.currentGeneration());
    await b.createSession(session, await b.currentGeneration());
    const bHidden = await b.hideSession(session, 0);
    let current = a;
    const slots = new Map<number, ConversationRetentionSlot>([
      [1, { id: session, version: 0, hidden: false, turns: new Set() }],
    ]);
    const actions = createConversationRetentionRemoval(
      { openStorage: async () => current },
      slots,
    );
    const handle = await actions.hide(1);
    expect(handle?.version).toBe(bHidden);
    current = b;
    await expect(actions.finalize(handle)).resolves.toBe(false);
    await expect(b.undoHiddenSession(session, bHidden!)).resolves.toBe(2);
    actions.releaseProtections();
  } finally {
    previous.close();
    replacement.close();
  }
});

test('dispose during a durable hide does not finalize a conversation without a live Undo offer', async () => {
  const f = await healthContextFixture();
  const stored = createConversationArtifactStorage(f.database);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const finalize = jest.spyOn(stored, 'finalizeHiddenSession');
  const owner = {
    ...stored,
    async hideSession(id: string, revision?: number) {
      const version = await stored.hideSession(id, revision);
      entered.resolve();
      await release.promise;
      return version;
    },
  };
  const retention = createConversationSessionRetention({
    openStorage: async () => owner,
    createId: () => 'unused',
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({ retention });
  const slot = store.getSnapshot().activeId;
  const session = 'synthetic-disposed-conversation';
  try {
    await stored.createSession(session, await stored.currentGeneration());
    await retention.attachExisting(slot, session, 0);
    const removal = store.remove(slot);
    await entered.promise;
    store.dispose();
    release.resolve();
    await removal;
    expect(finalize).not.toHaveBeenCalled();
    await expect(stored.undoHiddenSession(session, 1)).resolves.toBe(2);
  } finally {
    release.resolve();
    f.close();
  }
});

test('a rejected confirmation preserves Undo and does not retire the draft', async () => {
  const f = await healthContextFixture();
  const other = await healthContextFixture();
  const original = createConversationArtifactStorage(f.database);
  const replacement = createConversationArtifactStorage(other.database);
  const finalize = jest.spyOn(original, 'finalizeHiddenSession');
  let owner = original;
  const retention = createConversationSessionRetention({
    openStorage: async () => owner,
    createId: () => 'unused',
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({
    retention,
    restoreSession: async () => [],
  });
  const retire = jest.spyOn(store.photoDrafts, 'retireSession');
  const session = 'synthetic-owner-changed';
  const slot = store.getSnapshot().activeId;
  try {
    const generation = await original.currentGeneration();
    expect(await replacement.currentGeneration()).toBe(generation);
    await original.createSession(session, generation);
    await replacement.createSession(session, generation);
    await replacement.hideSession(session, 0);
    await retention.attachExisting(slot, session, 0);
    await store.remove(slot);
    const pending = store.getSnapshot().deleted!;
    owner = replacement;
    await store.confirmRemove(pending);
    expect(finalize).not.toHaveBeenCalled();
    expect(retire).not.toHaveBeenCalled();
    expect(store.getSnapshot().deleted).toBe(pending);
    expect(store.getSnapshot().sessions[0]?.deletionError).toBeTruthy();
    await store.undoRemove();
    expect(store.getSnapshot().deleted).toBe(pending);
    expect(retire).not.toHaveBeenCalled();
    expect(await original.activeSessionVersion(session)).toBeNull();
    expect(await replacement.activeSessionVersion(session)).toBeNull();
    owner = original;
    await store.undoRemove();
    expect(await original.activeSessionVersion(session)).toBe(2);
    expect(await replacement.undoHiddenSession(session, 1)).toBe(2);
  } finally {
    store.dispose();
    f.close();
    other.close();
  }
});

test('Undo rejects a newer generation behind the same storage object', async () => {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => 'unused',
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({
    retention,
    restoreSession: async () => [],
  });
  const session = 'synthetic-generation-changed';
  const id = store.getSnapshot().activeId;
  try {
    const generation = await storage.currentGeneration();
    await storage.createSession(session, generation);
    await retention.attachExisting(id, session, 0);
    await store.remove(id);
    const pending = store.getSnapshot().deleted!;
    // Model a restored row that reuses the same ID and hidden revision.
    await f.database.transaction(async tx => {
      await tx.execute(
        'UPDATE conversation_artifact_generation SET generation = generation + 1 WHERE singleton = 1',
      );
      await tx.execute(
        'UPDATE conversation_artifact_sessions SET generation = ? WHERE id = ?',
        [generation + 1, session],
      );
    });
    await store.undoRemove();
    expect(store.getSnapshot().deleted).toBe(pending);
    expect(await storage.activeSessionVersion(session)).toBeNull();
    expect(await storage.undoHiddenSession(session, 1, generation + 1)).toBe(2);
  } finally {
    store.dispose();
    f.close();
  }
});
