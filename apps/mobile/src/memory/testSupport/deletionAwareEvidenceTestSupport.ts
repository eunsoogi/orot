import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  type EvidenceBatch,
  type EvidenceReference,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';

function makeEvidence(reference: EvidenceReference): EvidenceBatch {
  return {
    items: [{ ...reference, content: 'Synthetic retained evidence.' }],
    coverage: [
      {
        sourceKind: reference.sourceKind,
        searchedSourceIds: [reference.sourceId],
        gaps: [],
        truncated: false,
        resultLimit: 5,
        returnedCount: 1,
      },
    ],
    conflicts: [],
  };
}

/** Builds a real local-search run so SQLite graph checkpoints can be interrupted at a safe boundary. */
export function createPersistentDeletionWorkflow(
  reference: EvidenceReference,
  provider: LanguageModelProvider,
  checkpointer: NonNullable<MultiAgentWorkflowOptions['checkpointer']>,
  restoreEvidence?: NonNullable<MultiAgentWorkflowOptions['restoreEvidence']>,
  operationRunId = 'delete-persisted-resume-run',
): MultiAgentWorkflowOptions<{ summary: string }> {
  const evidence = makeEvidence(reference);
  const tool: EvidenceSearchTool = {
    id: 'local-search',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read one synthetic local source for checkpoint resume.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', minLength: 1 } },
      required: ['query'],
      additionalProperties: false,
    },
    parseInput(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return undefined;
      const query = (value as Record<string, unknown>).query;
      return typeof query === 'string' && query.trim()
        ? { query: query.trim() }
        : undefined;
    },
    async search() {
      return evidence;
    },
  };
  return {
    execution: {
      operationRunId,
      providerId: provider.id,
      modelId: 'synthetic-model',
      recipient: 'synthetic-account',
      remoteProcessing: true,
      allowedScope: {
        sourceKinds: ['personal_record'],
        sourceIds: [reference.sourceId],
      },
      budget: {
        maxModelCalls: 3,
        maxToolCalls: 1,
        maxResearchCycles: 1,
        maxPayloadBytes: 32000,
        maxOutputTokens: 512,
        timeoutMs: 5000,
        maxEvidenceItems: 5,
      },
    },
    provider,
    request: 'Prepare synthetic visit questions.',
    task: {
      taskType: 'synthetic-visit-questions',
      taskVersion: '1',
      systemPrompt: 'Return a cautious, evidence-linked result.',
      resultSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['summary'],
        properties: { summary: { type: 'string' } },
      },
      createMessages: () => [
        { role: 'user', content: 'Prepare synthetic questions.' },
      ],
      validateResult: () => ({
        status: 'valid',
        value: { summary: 'Prepared.' },
      }),
    },
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    tools: [tool],
    consent: { authorize: async () => 'authorized' },
    restoreEvidence: restoreEvidence ?? (async () => evidence),
    checkpointer,
  };
}
