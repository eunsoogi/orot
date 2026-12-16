import { createConversationSessionStorage } from '../../aiFeatures/integration/conversationSessionStorage';
import { protectConversationPhotosForUndo } from '../conversationPhotoUndoProtection';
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

test('hidden sessions are not discoverable and undo keeps saved results after an in-period deletion', async () => {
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
    const firstUndo = await storage.hideSession('session');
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
    const restoredVersion = await storage.undoHiddenSession(
      'session',
      firstUndo!,
    );
    expect(await storage.read('turn')).toEqual(value);
    await expect(
      storage.append({ ...value, id: 'old-request' }, undefined, 0),
    ).rejects.toThrow();
    await expect(storage.hideSession('session', 0)).rejects.toThrow();
    await storage.append(
      { ...value, id: 'new-request' },
      undefined,
      restoredVersion,
    );
    const secondUndo = await storage.hideSession('session', restoredVersion);
    await expect(
      storage.undoHiddenSession('session', firstUndo!),
    ).rejects.toThrow();
    // #3142: the turn cites a period aggregate; deleting a row inside it
    // keeps the saved rows.
    await f.repository.delete('health_observation', f.inside.id);
    await storage.undoHiddenSession('session', secondUndo!);
    expect(await savedTurnIds(f.database)).toEqual(['new-request', 'turn']);
  } finally {
    f.close();
  }
});

test('a hidden session cannot return after a clear or finalization', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    const generation = await storage.currentGeneration();
    await storage.createSession('session', generation);
    const undo = await storage.hideSession('session');
    await storage.finalizeHiddenSession('session', undo!);
    await expect(storage.undoHiddenSession('session', undo!)).rejects.toThrow();
    await expect(
      storage.createSession('session', generation),
    ).rejects.toThrow();
    await storage.createSession('another', generation);
    const anotherUndo = await storage.hideSession('another');
    await f.repository.deleteAllLocalData();
    await expect(
      storage.undoHiddenSession('another', anotherUndo!),
    ).rejects.toThrow();
    await storage.hideSession('not-created');
    await expect(
      storage.createSession('not-created', await storage.currentGeneration()),
    ).rejects.toThrow();
  } finally {
    f.close();
  }
});

test('editing and reverting an in-period input while hidden keeps the saved output', async () => {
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
    const undo = await storage.hideSession('session');
    await f.repository.put('health_observation', {
      ...f.inside,
      value: { kind: 'quantity', amount: 99, unit: 'count/min' },
    });
    await f.repository.put('health_observation', f.inside);
    await storage.undoHiddenSession('session', undo!);
    expect(await savedTurnIds(f.database)).toEqual(['turn']);
  } finally {
    f.close();
  }
});

test('cold History preserves valid access, exact Undo and shared copies without assuming native cleanup', async () => {
  const f = await healthContextFixture();
  const live = protectConversationPhotosForUndo('still-reversible', 1);
  try {
    const storage = createConversationArtifactStorage(f.database);
    const generation = await storage.currentGeneration();
    for (const id of [
      'crash-hidden',
      'still-reversible',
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
    await storage.hideSession('crash-hidden');
    await storage.hideSession('still-reversible');
    await storage.hideSession('malformed-hidden');
    // Open through the actual History startup boundary with a fresh archive owner.
    const reopened = createConversationArtifactStorage(f.database);
    const fixture = localData([]);
    fixture.data.openConversationArtifactStorage = async () => reopened;
    const open = createConversationSessionStorage(async () => fixture.data);
    expect(await open()).toBe(reopened);
    expect(await reopened.pendingHiddenSessionPhotoCleanup()).toEqual([]);
    expect(await reopened.undoHiddenSession('crash-hidden', 1)).toBe(2);
    expect(await reopened.undoHiddenSession('still-reversible', 1)).toBe(2);
    const final = await reopened.hideSession('crash-hidden', 2);
    expect(await reopened.finalizeHiddenSession('crash-hidden', 1)).toBeNull();
    expect(await reopened.pendingHiddenSessionPhotoCleanup()).toEqual([]);
    expect(
      await reopened.finalizeHiddenSession('crash-hidden', final!),
    ).toEqual([owned]);
    expect(await reopened.activeSessionVersion('neighbor')).toBe(0);
    expect(await reopened.retainedRequestSourceIds()).toEqual([
      shared,
      'not-a-verified-opaque-file-id',
    ]);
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
    live();
    f.close();
  }
});
