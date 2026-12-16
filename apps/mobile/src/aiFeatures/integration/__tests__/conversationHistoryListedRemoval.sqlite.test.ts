import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationSessionOptions } from '../conversationSessionOptions';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import { seed, sessionsFor } from '../testSupport/listedHistoryFixture';

jest.setTimeout(120_000);

test('deleting an unopened row hides its saved conversation, and Undo lists it again without reading it', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 3);
    const store = sessionsFor(storage);
    await store.loadHistory();
    const target = store
      .getSnapshot()
      .sessions.find(item => item.listed?.id === 'saved-0000')!;
    await store.remove(target.id);
    expect(
      store.getSnapshot().sessions.some(item => item.id === target.id),
    ).toBe(false);
    expect(
      (await storage.listSessions()).items.map(item => item.id),
    ).not.toContain('saved-0000');
    store.undoRemove();
    for (
      let attempt = 0;
      attempt < 50 &&
      !(await storage.listSessions()).items.some(
        item => item.id === 'saved-0000',
      );
      attempt++
    )
      await new Promise(resolve => setTimeout(resolve, 10));
    expect((await storage.listSessions()).items.map(item => item.id)).toContain(
      'saved-0000',
    );
    store.dispose();
  });
});

test('listed rows match the eager main path in order, time, day and title', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 12);
    const lazy = sessionsFor(storage);
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    };
    const options = createConversationSessionOptions({
      loadLocalData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
    });
    // Without listed rows, History attaches and restores every conversation as on main.
    const eagerRetention = { ...options.retention! };
    delete (eagerRetention as { attachListed?: unknown }).attachListed;
    const eager = createConversationSessions({
      ...options,
      retention: eagerRetention,
    });
    await lazy.loadHistory();
    await eager.loadHistory();
    const rows = (store: typeof lazy) =>
      [...store.getSnapshot().sessions]
        .filter(session => session.id !== store.getSnapshot().activeId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
        .map(session => [
          session.title,
          session.createdAt,
          store.toolSourceSessionId(session.id) ?? session.listed?.id,
        ]);
    expect(
      eager.getSnapshot().sessions.filter(item => item.savedHistoryDisplay),
    ).toHaveLength(12);
    expect(rows(lazy)).toEqual(rows(eager));
    lazy.dispose();
    eager.dispose();
  });
});
