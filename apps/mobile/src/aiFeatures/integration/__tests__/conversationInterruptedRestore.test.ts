import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationSessionOptions } from '../conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';

test('a reopened request restores its question as interrupted without starting a provider', async () => {
  await withReopenableDatabase(async connection => {
    let storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    await storage.startRequest({
      id: 'request',
      sessionId: 'session',
      sessionVersion: 0,
      question: 'Synthetic question',
      createdAt: '2026-11-13T00:00:00.000Z',
    });
    connection.reopen();
    storage = createConversationArtifactStorage(connection.database);
    const registry = new LocalEvidenceReferenceRegistry();
    const data = localData([]).data;
    const options = createConversationSessionOptions({
      registry,
      loadLocalData: async () => ({
        ...data,
        openConversationArtifactStorage: async () => storage,
        conversationArtifactDiscovery: async () =>
          createConversationArtifactDiscovery({
            database: connection.database,
            storage,
            registry,
            data,
          }),
      }),
    });
    expect((await options.listSessions!()).items).toMatchObject([
      { id: 'session' },
    ]);
    expect(
      await options.restoreSession!('session', new AbortController().signal),
    ).toMatchObject([
      {
        question: 'Synthetic question',
        answer: '',
        interrupted: true,
        toolMessageId: 'request',
      },
    ]);
  });
});
