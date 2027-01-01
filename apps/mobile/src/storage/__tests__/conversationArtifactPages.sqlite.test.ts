import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

/** Restoring a conversation reads pages until none is left, so a turn that
 * comes back or a position that stays would repeat turns or never end. */
test.each([
  { turns: 5, limit: 1 },
  { turns: 5, limit: 2 },
  { turns: 6, limit: 3 },
  { turns: 53, limit: undefined },
])(
  'lists each of $turns saved turns once, newest first, and ends with page size $limit',
  async ({ turns, limit }) => {
    await withMigratedDatabase(async ({ database }) => {
      const storage = createConversationArtifactStorage(database);
      await storage.createSession('session', await storage.currentGeneration());
      const saved = Array.from({ length: turns }, (_, index) => ({
        id: `turn-${String(index).padStart(2, '0')}`,
        // The first and last turn have their own time. All others share one.
        createdAt: `2026-10-0${index === 0 ? 1 : index === turns - 1 ? 3 : 2}T00:00:00.000Z`,
      }));
      for (const turn of saved)
        await storage.append({
          ...turn,
          sessionId: 'session',
          providerId: 'synthetic',
          modelId: 'synthetic',
          status: 'complete',
          question: 'question',
          answer: 'answer',
          sources: [],
          citations: [],
        });

      const listed: { id: string; createdAt: string }[] = [];
      let pages = 0;
      let cursor: { createdAt: string; id: string } | undefined;
      do {
        const page = await storage.list('session', cursor, limit);
        listed.push(...page.items);
        cursor = page.nextCursor ?? undefined;
        pages += 1;
      } while (cursor && pages <= turns);

      expect(cursor).toBeUndefined();
      expect(pages).toBe(Math.ceil(turns / (limit ?? 50)));
      expect(listed).toEqual([...saved].reverse());
    });
  },
);

/** An empty conversation has no turn whose change could stop the last check of a restoration. */
test('an empty conversation deleted during a restoration fails its last read', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    await storage.createSession('empty', await storage.currentGeneration());
    const version = await storage.activeSessionVersion('empty');
    if (version === null) throw new Error('The session was not created.');
    expect(await storage.readSessionMany('empty', version, [])).toEqual([]);
    await storage.removeOwnedSession('empty', version);
    await expect(storage.readSessionMany('empty', version, [])).rejects.toThrow(
      'Conversation is unavailable.',
    );
  });
});
