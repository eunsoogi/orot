import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

test('relaunch restores an unchanged incomplete preview and source mutation removes it', async () => {
  const lease = {
    requestId: 'request',
    sessionId: 'session',
    sessionVersion: 0,
  };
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
    const boundary = await storage.invalidatePreview(lease);
    expect(
      await storage.preparePreview(lease, boundary, {
        providerId: 'provider',
        modelId: 'model',
        sources: [],
      }),
    ).toBe(true);
    expect(
      await storage.writePreview(lease, boundary, 'Synthetic fragment'),
    ).toBe(true);
    connection.reopen();
    storage = createConversationArtifactStorage(connection.database);
    await storage.interruptRecoveredRequests();
    expect(await storage.readInterruptedPreview(lease)).toBe(
      'Synthetic fragment',
    );
    connection.reopen();
    await connection.database.execute(
      'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
      ['source', '{}'],
    );
    connection.reopen();
    storage = createConversationArtifactStorage(connection.database);
    await storage.interruptRecoveredRequests();
    expect(await storage.readInterruptedPreview(lease)).toBeNull();
    expect(
      (
        await connection.database.execute(
          'SELECT request_id FROM conversation_request_previews',
        )
      ).rows,
    ).toEqual([]);
  });
});
