import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  bindConversationRequestHide,
  type ConversationRequestAdmission,
} from '../conversationRequestAdmission';
import { createConversationRetentionRemoval } from '../../ragConversation/conversationRetentionRemoval';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationRetentionSlot } from '../../ragConversation/conversationSessionTurns';

test('an admitted deletion cannot remove a replacement archive owner with the same identity', async () => {
  const previous = await healthContextFixture();
  const replacement = await healthContextFixture();
  try {
    const a = createConversationArtifactStorage(previous.database);
    const b = createConversationArtifactStorage(replacement.database);
    const session = 'synthetic-restored-conversation';
    const generation = await a.currentGeneration();
    expect(await b.currentGeneration()).toBe(generation);
    await a.createSession(session, generation);
    await b.createSession(session, generation);
    let admission: ConversationRequestAdmission | undefined;
    await a.startRequest({
      id: 'request',
      sessionId: session,
      sessionVersion: 0,
      question: 'synthetic',
      createdAt: '2026-12-03T00:00:00.000Z',
      onCommittedAdmission: receipt => {
        admission = receipt;
      },
    });
    const operation = bindConversationRequestHide(
      previous.database,
      admission!,
      new AbortController().signal,
      () => true,
    );
    expect(operation).toBeDefined();
    const slots = new Map<number, ConversationRetentionSlot>([
      [1, { id: session, version: 0, hidden: false, turns: new Set() }],
    ]);
    const actions = createConversationRetentionRemoval(
      { openStorage: async () => b },
      slots,
    );
    await expect(
      actions.remove(1, { storage: a, generation, operation: operation! }),
    ).rejects.toThrow('owner changed');
    expect(await a.activeSessionVersion(session)).toBe(0);
    expect(await b.activeSessionVersion(session)).toBe(0);
  } finally {
    previous.close();
    replacement.close();
  }
});

test('disposing during a committed deletion cannot restore the deleted conversation', async () => {
  const f = await healthContextFixture();
  const stored = createConversationArtifactStorage(f.database);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const owner = {
    ...stored,
    async removeOwnedSession(
      ...args: Parameters<typeof stored.removeOwnedSession>
    ) {
      const sources = await stored.removeOwnedSession(...args);
      entered.resolve();
      await release.promise;
      return sources;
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
    const generation = await stored.currentGeneration();
    await stored.createSession(session, generation);
    await retention.attachExisting(slot, session, 0);
    const removal = store.remove(slot);
    await entered.promise;
    store.dispose();
    release.resolve();
    await removal;
    expect(await stored.activeSessionVersion(session)).toBeNull();
    await expect(stored.createSession(session, generation)).rejects.toThrow();
  } finally {
    release.resolve();
    f.close();
  }
});

test('an obsolete generation cannot remove a replacement row behind the same storage object', async () => {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);
  const session = 'synthetic-generation-changed';
  try {
    const generation = await storage.currentGeneration();
    await storage.createSession(session, generation);
    // Model a restored row that reuses the same ID and active revision.
    await f.database.transaction(async tx => {
      await tx.execute(
        'UPDATE conversation_artifact_generation SET generation = generation + 1 WHERE singleton = 1',
      );
      await tx.execute(
        'UPDATE conversation_artifact_sessions SET generation = ? WHERE id = ?',
        [generation + 1, session],
      );
    });
    await expect(
      storage.removeOwnedSession(session, 0, generation),
    ).rejects.toThrow('generation changed');
    expect(await storage.activeSessionVersion(session)).toBe(0);
    await expect(
      storage.removeOwnedSession(session, 1, generation + 1),
    ).rejects.toThrow();
    expect(await storage.activeSessionVersion(session)).toBe(0);
  } finally {
    f.close();
  }
});
