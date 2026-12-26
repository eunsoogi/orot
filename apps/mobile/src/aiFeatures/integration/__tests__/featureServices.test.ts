import '../../../../test-support/mocks/unlockedDevice';
import { createAiFeatureServices } from '../featureServices';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  apple,
  consent,
  localData,
  memoryRecord,
  selectionStore,
} from '../testSupport/featureServiceFixtures';

const toolRequest = {
  operationRunId: 'lazy-test',
  operationKey: 'tool-1',
  input: { query: '기억 내용' },
  allowedScope: { sourceKinds: ['reviewed_memory' as const] },
  resultLimit: 8,
  maxPayloadBytes: 64 * 1024,
  signal: new AbortController().signal,
};

describe('createAiFeatureServices local evidence integration', () => {
  it('indexes only new or changed chunks before searching each local snapshot', async () => {
    const first = memoryRecord(1);
    const second = memoryRecord(2);
    const source = localData([first, second]);
    const ragRunner = jest.fn(
      async (options: Parameters<typeof runRagConversationTurn>[0]) => {
        await options.workflow.tools[1]!.search({
          ...toolRequest,
          operationRunId: options.workflow.execution.operationRunId,
        });
        return { status: 'insufficient' as const };
      },
    );
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => apple,
      },
      loadLocalData: async () => source.data,
      ragRunner: ragRunner as unknown as typeof runRagConversationTurn,
    });

    await services.sendRagMessage('기억 내용', []);
    expect(source.eventOrder.slice(0, 2)).toEqual(['index', 'search']);
    expect(source.data.readCandidates).not.toHaveBeenCalled();
    expect(source.data.loadCurrentChunks).not.toHaveBeenCalled();
    expect(source.data.loadStaleArtifacts).not.toHaveBeenCalled();
    expect(source.indexedChunks[0]).toHaveLength(2);

    await services.sendRagMessage('기억 내용', []);
    expect(source.indexedChunks).toHaveLength(1);

    const changed = { ...first, text: '수정된 기억 내용' };
    source.replaceMemoryRecords([changed, second, memoryRecord(3)]);
    await services.sendRagMessage('기억 내용', []);
    expect(source.indexedChunks[1]).toHaveLength(2);
    expect(source.indexedChunks[1]?.map(chunk => chunk.text)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('수정된 기억 내용'),
        expect.stringContaining('기억 내용 3'),
      ]),
    );
  });

  it('returns reviewed memories and exact citations only when the workflows invoke a tool', async () => {
    const records = [memoryRecord(1), memoryRecord(2), memoryRecord(3)];
    const source = localData(records);
    let ragOptions: Parameters<typeof runRagConversationTurn>[0] | undefined;
    let ragInvocation: Parameters<typeof runRagConversationTurn>[1] | undefined;
    let ragBatch: import('@orot/agent-runtime').EvidenceBatch | undefined;
    const ragRunner = jest.fn(
      async (
        options: Parameters<typeof runRagConversationTurn>[0],
        invocation: Parameters<typeof runRagConversationTurn>[1],
      ) => {
        ragOptions = options;
        ragInvocation = invocation;
        const result = await options.workflow.tools[1]!.search({
          ...toolRequest,
          operationRunId: options.workflow.execution.operationRunId,
        });
        if ('items' in result) ragBatch = result;
        return { status: 'no_evidence' } as const;
      },
    ) as unknown as typeof runRagConversationTurn;
    let operation = 0;
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => apple,
      },
      loadLocalData: async () => source.data,
      ragRunner,
      createOperationRunId: () => `test-run-${++operation}`,
    });

    const onProgress = jest.fn();
    const onTaskStreamEvent = jest.fn();
    await services.sendRagMessage('기억 내용 확인', [], undefined, {
      onProgress,
      onTaskStreamEvent,
    });
    expect(source.searchedChunks[0]).toHaveLength(records.length);
    expect(ragOptions?.workflow.provider).toBe(apple.provider);
    expect(ragOptions?.workflow.execution).toMatchObject({
      providerId: apple.provider.id,
      modelId: apple.modelId,
      remoteProcessing: false,
      operationRunId: 'test-run-1',
    });
    expect(ragOptions?.workflow.consent).toBe(consent);
    expect(ragInvocation?.onProgress).toBe(onProgress);
    expect(ragInvocation?.onTaskStreamEvent).toBe(onTaskStreamEvent);
    const current = await ragOptions?.loadCurrentEvidence(
      '기억 내용 확인',
      new AbortController().signal,
    );
    expect(current?.batch.items).toHaveLength(0);
    expect(current?.chunks).toHaveLength(0);
    expect(ragBatch?.items).toHaveLength(records.length);
    const ragItem = ragBatch?.items[0];
    if (!ragItem) throw new Error('Expected an aliased RAG evidence item.');
    expect(ragOptions?.resolveLocalEvidenceIdentity?.(ragItem)).toEqual(
      services.resolveSource(ragItem),
    );
    expect(current?.batch.coverage).toEqual([]);

    const reference = {
      sourceKind: ragItem.sourceKind,
      sourceId: ragItem.sourceId,
      sourceRevision: ragItem.sourceRevision,
      evidenceId: ragItem.evidenceId,
      evidenceRevision: ragItem.evidenceRevision,
      locator: ragItem.locator,
      effectiveTime: ragItem.effectiveTime,
      ...(ragItem.unit === undefined ? {} : { unit: ragItem.unit }),
      reviewState: ragItem.reviewState,
    };
    expect(services.resolveSource(reference)).toMatchObject({
      sourceKind: 'reviewed_memory',
      sourceId: records[0]?.id,
      evidenceId: records[0]?.id,
    });
    await expect(
      services.readSource(ragItem, new AbortController().signal),
    ).resolves.toMatchObject({
      status: 'available',
      document: {
        sourceKind: 'reviewed_memory',
        record: { id: records[0]?.id, text: records[0]?.text },
      },
    });

    const memoryTool = ragOptions?.workflow.tools.find(
      tool => tool.sourceKind === 'reviewed_memory',
    );
    if (!memoryTool)
      throw new Error('Expected the local reviewed-memory search tool.');
    const scopedResult = await memoryTool.search({
      operationRunId: ragOptions!.workflow.execution.operationRunId,
      operationKey: 'reviewed-memory-query',
      input: { query: '기억 내용' },
      allowedScope: {
        sourceKinds: ['reviewed_memory'],
        sourceIds: [ragItem.sourceId],
      },
      resultLimit: 2,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    });
    if ('items' in scopedResult) {
      expect(scopedResult.items).toHaveLength(1);
      expect(scopedResult.items[0]?.content).not.toContain('source-private-1');
    }
    const boundedResult = await memoryTool.search({
      operationRunId: ragOptions!.workflow.execution.operationRunId,
      operationKey: 'bounded-memory-query',
      input: { query: '기억 내용' },
      allowedScope: { sourceKinds: ['reviewed_memory'] },
      resultLimit: 2,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    });
    if ('items' in boundedResult) {
      expect(boundedResult.items).toHaveLength(2);
      expect(boundedResult.coverage[0]?.truncated).toBe(true);
      expect(boundedResult.coverage[0]?.selectionMethod).toBe(
        'ranked_retrieval',
      );
    }
  });
});
