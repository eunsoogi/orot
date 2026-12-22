import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceSearchRequest,
  EvidenceSearchTool,
  EvidenceSourceKind,
} from '@orot/agent-runtime';
import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';

export const growingToolId = 'local-personal-records';

/** One new synthetic record per read, then the same last record again. */
export function growingEvidence(
  distinct: number,
  {
    admit = item => item,
    sourceKind = 'personal_record',
  }: {
    admit?(item: EvidenceItem): EvidenceItem | undefined;
    sourceKind?: EvidenceSourceKind;
  } = {},
) {
  const admitted = new Map<string, EvidenceItem>();
  let reads = 0;
  const next = (request?: EvidenceSearchRequest): EvidenceBatch => {
    const id = `synthetic-growth-${Math.min(++reads, distinct)}`;
    const item =
      admitted.get(id) ??
      admit({
        sourceKind,
        sourceId: id,
        sourceRevision: 'r1',
        evidenceId: id,
        evidenceRevision: 'r1',
        locator: { kind: 'record', id },
        effectiveTime: '2035-01-01T02:00:00Z',
        reviewState: 'reviewed',
        content: `Synthetic note ${reads}`,
      });
    if (!item) throw new Error('Expected an admitted synthetic record.');
    admitted.set(id, item);
    return {
      items: [item],
      coverage: [
        {
          sourceKind,
          searchedSourceIds: [item.sourceId],
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
          ...(request?.allowedScope.timeRange && {
            requestedTimeRange: request.allowedScope.timeRange,
          }),
        },
      ],
      conflicts: [],
    };
  };
  const tool: EvidenceSearchTool = {
    id: growingToolId,
    description: 'Read one more synthetic record.',
    sourceKind,
    execution:
      sourceKind === 'external_medical'
        ? 'external_read_only'
        : 'local_read_only',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
      additionalProperties: false,
    },
    parseInput: value => value as JsonObject,
    search: async request => next(request),
  };
  return { tool, next, reads: () => reads };
}

export const growingRead = (call: number): LanguageModelResponse => ({
  text: '',
  toolCalls: [
    {
      id: `growing-read-${call}`,
      name: growingToolId,
      arguments: { query: `synthetic ${call}` },
    },
  ],
  finishReason: 'tool_calls',
});
