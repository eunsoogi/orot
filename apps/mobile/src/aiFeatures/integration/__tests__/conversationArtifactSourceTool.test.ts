import { createManualHistoryRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { reference } from '../../../diseaseHypotheses/taskTestSupport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';
import { fingerprint } from '../evidenceUtils';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationArtifactTool } from '../conversationArtifactTool';
import { createArtifactSourceTool } from '../artifactSourceTool';
import { liveCommonExecution } from '../../../voiceConversation/liveCommonPortScope';
import { canonicalLiveCommonRegistration } from '../../../voiceConversation/createLiveCommonHealthPort';
import { witness } from '../../../voiceConversation/testSupport/fakeLiveCommonNative';

test('follows a conversation source through its own catalog and revokes it when the parent is deleted', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    const history = createManualHistoryRepository(connection.database);
    const entry = await history.create({
      kind: 'note',
      title: 'Synthetic',
      details: 'Synthetic history',
      effectiveDate: { status: 'unknown' },
    });
    const evidence = await history.getEvidence(entry.id);
    const storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    await storage.append({
      id: 'shared-id',
      sessionId: 'session',
      createdAt: '2035-01-01T00:00:00.000Z',
      providerId: 'provider',
      modelId: 'model',
      status: 'complete',
      question: 'question',
      answer: 'answer',
      delivery: {
        submittedAt: '2035-01-01T00:00:00.000Z',
        acceptedAt: '2035-01-01T00:00:01.000Z',
        readAt: '2035-01-01T00:00:02.000Z',
      },
      sources: [
        {
          reference,
          records: [
            {
              kind: 'manual_history',
              id: entry.id,
              revision: fingerprint(evidence),
            },
          ],
        },
      ],
      citations: [reference],
    });
    const registry = new LocalEvidenceReferenceRegistry();
    const wrongCatalog = jest.fn(async () => {
      throw new Error('wrong catalog');
    });
    const data = Object.assign(localData([]).data, {
      manualHistory: history,
      findIdentifiers: async () => [entry.id],
      summaryArtifactDiscovery: wrongCatalog,
      conversationArtifactDiscovery: async (
        currentRegistry: LocalEvidenceReferenceRegistry,
      ) =>
        createConversationArtifactDiscovery({
          database: connection.database,
          storage,
          data,
          registry: currentRegistry,
        }),
    });
    const restored = await restoreConversationArtifact({
      id: 'shared-id',
      storage,
      registry,
      data,
      signal: new AbortController().signal,
    });
    if (!restored) throw new Error('Missing conversation');
    expect(restored.delivery).toEqual({
      submittedAt: '2035-01-01T00:00:00.000Z',
      acceptedAt: '2035-01-01T00:00:01.000Z',
      readAt: '2035-01-01T00:00:02.000Z',
    });
    const execution = liveCommonExecution(
      canonicalLiveCommonRegistration({
        ...witness,
        policy: 'common-tools-v4',
      }),
    );
    const call = {
      callId: 'synthetic-call',
      sessionId: 'synthetic-session',
      delegationId: 'synthetic-delegation',
      responseId: 'original-response',
      challengeId: 'synthetic-challenge',
      toolCallId: 'synthetic-tool',
      name: 'artifact-personal-source',
      args: '{}',
    };
    const prior = await createConversationArtifactTool(data, registry).search({
      operationRunId: execution(call).operationRunId,
      operationKey: 'search',
      input: { query: 'question' },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 1,
      maxPayloadBytes: 20000,
      signal: new AbortController().signal,
    });
    if ('status' in prior) throw new Error('Unexpected consent result');
    const excerpt = JSON.parse(prior.items[0]?.content ?? 'null');
    expect(excerpt?.sources).toEqual([
      {
        kind: 'personal_record',
        evidenceId: expect.stringMatching(/^e[0-9]+$/),
      },
    ]);
    const evidenceId = excerpt.sources[0].evidenceId as string;
    const tool = createArtifactSourceTool('personal_record', data, registry);
    const request = {
      operationRunId: execution(call).operationRunId,
      operationKey: 'follow',
      input: { evidenceId },
      allowedScope: { sourceKinds: ['personal_record' as const] },
      resultLimit: 1,
      maxPayloadBytes: 20000,
      signal: new AbortController().signal,
    };
    for (const malformedId of ['e', 'e1234567890123', 'invalid', 'e1.5']) {
      const input = { evidenceId: malformedId };
      expect(tool.parseInput(input)).toBeUndefined();
      await expect(tool.search({ ...request, input })).rejects.toThrow(
        'Artifact source scope is unavailable.',
      );
    }
    // Lineage stays within the same completed response. A later response
    // cannot use its alias, even on the same call/session/delegation.
    await expect(
      tool.search({
        ...request,
        operationRunId: execution({ ...call, responseId: 'another-response' })
          .operationRunId,
      }),
    ).rejects.toThrow('unavailable');
    const result = await tool.search(request);
    if ('status' in result) throw new Error('Unexpected consent result');
    expect(result.items[0]?.content).toContain('Synthetic history');
    expect(result.items[0]?.content).not.toContain(entry.id);
    expect(wrongCatalog).not.toHaveBeenCalled();
    const original = await storage.read('shared-id');
    await connection.database.execute(
      'UPDATE conversation_artifacts SET result_json = ? WHERE id = ?',
      [JSON.stringify({ ...original, answer: 'revised' }), 'shared-id'],
    );
    await expect(tool.search(request)).rejects.toThrow('unavailable');
    await connection.database.execute(
      'UPDATE conversation_artifacts SET result_json = ? WHERE id = ?',
      [JSON.stringify(original), 'shared-id'],
    );
    jest.spyOn(data, 'findIdentifiers').mockImplementationOnce(async () => {
      await storage.deleteSession('session');
      return [];
    });
    await expect(tool.search(request)).rejects.toThrow('unavailable');
    await expect(tool.search(request)).rejects.toThrow('unavailable');
  } finally {
    connection.close();
  }
});
