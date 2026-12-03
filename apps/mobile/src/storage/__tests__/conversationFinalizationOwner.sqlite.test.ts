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
    try {
      await actions.finalize(handle);
    } catch {
      // Fail-closed or a no-op is fine; the replacement record must survive.
    }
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
