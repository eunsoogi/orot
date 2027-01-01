import { sourcesOpen } from '../testSupport/sourcesOpen';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { restoreConversationSessionPage } from '../conversationSessionRestoration';
import { fingerprint } from '../evidenceUtils';
import { localData, memoryRecord } from '../testSupport/featureServiceFixtures';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';

test('reopens a saved conversation with fresh source aliases and rejects it after source deletion', async () => {
  await withReopenableDatabase(async connection => {
    const record = memoryRecord(1);
    await new SqlCipherAgentMemoryStorage(connection.database).append(record);
    let storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    const original = {
      ...reference,
      sourceKind: 'reviewed_memory' as const,
      sourceId: record.id,
      evidenceId: record.id,
      privateExtra: 'synthetic secret',
    };
    await storage.append({
      id: 'turn',
      sessionId: 'session',
      createdAt: '2026-10-05T00:00:00.000Z',
      providerId: 'provider',
      modelId: 'model',
      status: 'complete',
      question: 'question',
      answer: 'answer',
      citations: [original],
      sources: [
        {
          reference: original,
          records: [
            {
              kind: 'reviewed_memory',
              id: record.id,
              revision: fingerprint({ text: record.text, meta: record.meta }),
            },
          ],
        },
      ],
    });
    connection.reopen();
    storage = createConversationArtifactStorage(connection.database);
    expect((await storage.listSessions()).items).toEqual([
      {
        id: 'session',
        updatedAt: '2026-10-05T00:00:00.000Z',
        version: 0,
        title: { kind: 'question', text: 'question' },
      },
    ]);
    const registry = new LocalEvidenceReferenceRegistry();
    const data = localData([record]).data;
    const page = await restoreConversationSessionPage({
      sessionId: 'session',
      storage,
      registry,
      data,
      signal: new AbortController().signal,
    });
    expect(page.items.map(item => item.answer)).toEqual(['answer']);
    expect(page.items[0]?.citations[0]?.evidenceId).not.toBe(record.id);
    await storage.append({ ...(await storage.read('turn'))!, id: 'turn-2' });
    await connection.database.execute(
      "INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('broken', 'session', 'broken', '{}')",
    );
    const firstPage = await restoreConversationSessionPage({
      sessionId: 'session',
      storage,
      registry,
      data,
      limit: 1,
      signal: new AbortController().signal,
    });
    expect(firstPage.nextCursor).not.toBeNull();
    const nextPage = await restoreConversationSessionPage({
      sessionId: 'session',
      storage,
      registry,
      data,
      limit: 1,
      cursor: firstPage.nextCursor!,
      signal: new AbortController().signal,
    });
    expect(
      [...firstPage.items, ...nextPage.items].map(item => item.id).sort(),
    ).toEqual(['turn', 'turn-2']);
    await storage.createSession(
      'held-session',
      await storage.currentGeneration(),
    );
    await storage.append({
      ...(await storage.read('turn'))!,
      id: 'held-turn',
      sessionId: 'held-session',
    });
    await expect(
      restoreConversationSessionPage({
        sessionId: 'held-session',
        registry,
        data,
        signal: new AbortController().signal,
        storage: {
          ...storage,
          async readMany(ids) {
            await storage.removeOwnedSession('held-session');
            return storage.readMany(ids);
          },
        },
      }),
    ).rejects.toThrow('Conversation content changed during restoration.');
    const restored = await restoreConversationArtifact({
      id: 'turn',
      storage,
      registry,
      data,
      signal: new AbortController().signal,
    });
    expect(restored?.answer).toBe('answer');
    const citation = restored!.citations[0]!;
    expect(citation.evidenceId).not.toBe(record.id);
    expect(JSON.stringify(citation)).not.toContain('synthetic secret');
    expect(JSON.stringify(registry.resolve(citation))).not.toContain(
      'synthetic secret',
    );
    expect(
      (await registry.readSource(citation, new AbortController().signal))
        .status,
    ).toBe('available');
    await connection.database.execute(
      'INSERT INTO agent_memory_removed_sources (source_id) VALUES (?)',
      [record.id],
    );
    const stillPresent = await connection.database.execute(
      'SELECT id FROM agent_memory_records WHERE id = ?',
      [record.id],
    );
    expect(stillPresent.rows).toHaveLength(1);
    expect((await storage.listSessions()).items).toEqual([]);
    expect(
      (
        await restoreConversationSessionPage({
          sessionId: 'session',
          storage,
          registry,
          data,
          signal: new AbortController().signal,
        })
      ).items,
    ).toEqual([]);
    expect(
      (await registry.readSource(citation, new AbortController().signal))
        .status,
    ).not.toBe('available');
    expect(
      await sourcesOpen(registry, [citation], new AbortController().signal),
    ).toBe(false);
    expect(
      await restoreConversationArtifact({
        id: 'turn',
        storage,
        registry: new LocalEvidenceReferenceRegistry(),
        data,
        signal: new AbortController().signal,
      }),
    ).toBeNull();
  });
});
