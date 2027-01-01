import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';

type Storage = ReturnType<typeof createConversationArtifactStorage>;

const withDiscovery = (
  check: (
    discovery: ReturnType<typeof createConversationArtifactDiscovery>,
    storage: Storage,
  ) => Promise<void>,
) =>
  withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    await storage.createSession('saved', await storage.currentGeneration());
    const discovery = createConversationArtifactDiscovery({
      database,
      storage,
      registry: new LocalEvidenceReferenceRegistry(),
      data: localData([]).data,
    });
    await check(discovery, storage);
  });

const { signal } = new AbortController();

test('a restored conversation keeps a turn that was saved as partial', () =>
  withDiscovery(async (discovery, storage) => {
    for (const id of ['1', '2', '3'])
      await storage.append({
        id,
        sessionId: 'saved',
        createdAt: '2026-10-05T00:00:00.000Z',
        providerId: 'provider',
        modelId: 'model',
        status: id === '2' ? 'partial' : 'complete',
        question: `question ${id}`,
        answer: `answer ${id}`,
        sources: [],
        citations: [],
      });
    const page = await discovery.readSession({ sessionId: 'saved', signal });
    expect(page.items.map(item => [item.answer, item.status])).toEqual([
      ['answer 3', 'complete'],
      ['answer 2', 'partial'],
      ['answer 1', 'complete'],
    ]);
  }));

test('the last check of a restoration refuses an empty conversation that was deleted meanwhile', () =>
  withDiscovery(async (discovery, storage) => {
    const version = await discovery.activeSessionVersion('saved');
    if (version === null) throw new Error('The session was not created.');
    expect(
      await discovery.revalidateSession('saved', version, [], signal),
    ).toBe(true);
    await storage.removeOwnedSession('saved', version);
    await expect(
      discovery.revalidateSession('saved', version, [], signal),
    ).rejects.toThrow('Conversation is unavailable.');
  }));
