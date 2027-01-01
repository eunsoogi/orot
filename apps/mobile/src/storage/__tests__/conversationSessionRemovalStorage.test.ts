import { createConversationSessionStorage } from '../../aiFeatures/integration/conversationSessionStorage';
import { finalizeLegacyHiddenConversations } from '../finalizeLegacyHiddenConversations';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';

const savedTurnIds = async (database: {
  execute: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
}) =>
  (
    await database.execute(
      "SELECT id FROM conversation_artifacts WHERE session_id = 'session' ORDER BY id",
    )
  ).rows.map(row => row.id);

test('final deletion withdraws discovery and fences late results after an in-period deletion', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    await storage.createSession('session', await storage.currentGeneration());
    const value = {
      id: 'turn',
      sessionId: 'session',
      createdAt: '2026-10-05T00:00:00.000Z',
      providerId: 'provider',
      modelId: 'model',
      status: 'complete' as const,
      question: 'question',
      answer: 'answer',
      sources: f.saved.sources,
      citations: [f.saved.sources[0]!.reference],
    };
    await storage.append(value);
    // Deleting a row inside a cited aggregate alone keeps the saved output.
    await f.repository.delete('health_observation', f.inside.id);
    expect(await savedTurnIds(f.database)).toEqual(['turn']);
    await storage.removeOwnedSession('session', 0);
    expect(await storage.read('turn')).toBeNull();
    expect((await storage.list('session')).items).toEqual([]);
    await expect(storage.append({ ...value, id: 'late' })).rejects.toThrow();
    const discovery = createConversationArtifactDiscovery({
      database: f.database,
      storage,
      registry: new LocalEvidenceReferenceRegistry(),
      data: localData([]).data,
    });
    expect((await discovery.search({ query: '', limit: 10 })).items).toEqual(
      [],
    );
    expect(await savedTurnIds(f.database)).toEqual([]);
    await expect(
      storage.append({ ...value, id: 'old-request' }, undefined, 0),
    ).rejects.toThrow();
  } finally {
    f.close();
  }
});

test('a deleted session cannot be recreated and a cleared generation cannot return', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    const generation = await storage.currentGeneration();
    await storage.createSession('session', generation);
    await storage.removeOwnedSession('session');
    await expect(
      storage.createSession('session', generation),
    ).rejects.toThrow();
    await storage.createSession('another', generation);
    await f.repository.deleteAllLocalData();
    await expect(
      storage.removeOwnedSession('another', 0, generation),
    ).rejects.toThrow();
    await storage.removeOwnedSession('not-created');
    await expect(
      storage.createSession('not-created', await storage.currentGeneration()),
    ).rejects.toThrow();
  } finally {
    f.close();
  }
});

test('legacy hidden cleanup finalizes rows and preserves shared files without assuming native cleanup', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    const generation = await storage.currentGeneration();
    for (const id of [
      'crash-hidden',
      'other-hidden',
      'neighbor',
      'malformed-hidden',
    ])
      await storage.createSession(id, generation);
    const owned = '1382cf16-7f62-4d2b-a854-f3f2bbfb4d06';
    const shared = '2dade5ea-9bdd-4f4d-998d-e38b297d71a6';
    const seed = [
      ['owned-turn', 'crash-hidden', owned],
      ['shared-turn', 'crash-hidden', shared],
      ['neighbor-turn', 'neighbor', shared],
      ['malformed-turn', 'malformed-hidden', 'not-a-verified-opaque-file-id'],
    ];
    for (const [id, sessionId, sourceId] of seed) {
      // Model the durable output of accepted checkpoints, including a legacy shared link.
      await f.database.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status, input_json) VALUES (?, ?, 0, 'synthetic', '2026-10-05T00:00:00.000Z', 'interrupted', NULL)",
        [id!, sessionId!],
      );
      await f.database.execute(
        'INSERT INTO conversation_request_sources (request_id, source_id) VALUES (?, ?)',
        [id!, sourceId!],
      );
    }
    // A legacy release persisted the hidden state without a confirmed removal.
    await f.database.execute(
      "UPDATE conversation_artifact_sessions SET hidden=1, version=1 WHERE id IN ('crash-hidden','other-hidden','malformed-hidden')",
    );
    const reopened = createConversationArtifactStorage(f.database);
    const fixture = localData([]);
    fixture.data.openConversationArtifactStorage = async () => reopened;
    const open = createConversationSessionStorage(async () => fixture.data);
    expect(await finalizeLegacyHiddenConversations(f.database)).toEqual(
      expect.arrayContaining([
        'crash-hidden',
        'other-hidden',
        'malformed-hidden',
      ]),
    );
    expect(await open()).toBe(reopened);
    expect(await reopened.activeSessionVersion('crash-hidden')).toBeNull();
    expect(await reopened.activeSessionVersion('neighbor')).toBe(0);
    expect(await reopened.retainedRequestSourceIds()).toEqual([shared]);
    expect(await reopened.pendingHiddenSessionPhotoCleanup()).toEqual([owned]);
    // A native queue slot alone cannot fence this independently committing writer.
    const forbidLateCatalogOwner = () =>
      f.database.execute('INSERT INTO source_records (id) VALUES (?)', [owned]);
    await expect(forbidLateCatalogOwner()).rejects.toThrow(
      'Conversation attachment was retired',
    );
    // A cold reopen has no trustworthy native receipt, so the claim remains pending.
    expect(await open()).toBe(reopened);
    expect(await reopened.pendingHiddenSessionPhotoCleanup()).toEqual([owned]);
  } finally {
    f.close();
  }
});
