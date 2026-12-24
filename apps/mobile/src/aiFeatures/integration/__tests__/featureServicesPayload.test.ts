import { createAiFeatureServices } from '../featureServices';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  jsonByteLength,
  MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
} from '../evidenceUtils';
import {
  apple,
  consent,
  localData,
  memoryRecord,
  selectionStore,
} from '../testSupport/featureServiceFixtures';

it('keeps oversized local evidence out of conversation and tool payloads', async () => {
  const record = { ...memoryRecord(1), text: '한'.repeat(8_000) };
  const source = localData([record]);
  let ragToolResult:
    import('@orot/agent-runtime').EvidenceSearchOutcome | undefined;
  const ragRunner = jest.fn(
    async (
      options: Parameters<typeof runRagConversationTurn>[0],
      invocation: Parameters<typeof runRagConversationTurn>[1] = {},
    ) => {
      expect(options.publicEvidence?.items ?? []).toHaveLength(0);
      const signal = invocation.signal ?? new AbortController().signal;
      ragToolResult = await options.workflow.tools[1]!.search({
        operationRunId: options.workflow.execution.operationRunId,
        operationKey: 'tool-1',
        input: { query: options.question },
        allowedScope: { sourceKinds: ['reviewed_memory'] },
        resultLimit: 8,
        maxPayloadBytes: 64 * 1024,
        signal,
      });
      return { status: 'insufficient' } as const;
    },
  ) as unknown as typeof runRagConversationTurn;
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
  });

  await expect(services.sendRagMessage('기억 내용', [])).resolves.toEqual({
    status: 'insufficient',
  });
  expect(
    ragToolResult &&
      'items' in ragToolResult &&
      ragToolResult.coverage[0]?.truncated,
  ).toBe(true);
  expect(jsonByteLength(ragToolResult)).toBeLessThanOrEqual(
    MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
  );
});
