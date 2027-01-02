import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceSearchRequest,
  EvidenceSearchTool,
  EvidenceSourceKind,
} from '@orot/agent-runtime';
import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';

export const growingToolId = 'local-personal-records';

export type SyntheticReadOptions = {
  admit?(item: EvidenceItem): EvidenceItem | undefined;
  sourceKind?: EvidenceSourceKind;
};

/** The synthetic reads of one run: as a tool, or as single batches. */
export type SyntheticReads = (options?: SyntheticReadOptions) => {
  readonly tool: EvidenceSearchTool;
  next(request?: EvidenceSearchRequest): EvidenceBatch;
  reads(): number;
};

/** One new synthetic record per read, then the same last record again. */
export function growingEvidence(
  distinct: number,
  {
    admit = item => item,
    sourceKind = 'personal_record',
  }: SyntheticReadOptions = {},
): ReturnType<SyntheticReads> {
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
  return {
    tool: syntheticReadTool(sourceKind, next),
    next,
    reads: () => reads,
  };
}

export function syntheticReadTool(
  sourceKind: EvidenceSourceKind,
  next: (request?: EvidenceSearchRequest) => EvidenceBatch,
): EvidenceSearchTool {
  return {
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
}

export const growingRead = (
  call: number,
  queryOrdinal = call,
): LanguageModelResponse => ({
  text: '',
  toolCalls: [
    {
      id: `growing-read-${call}`,
      name: growingToolId,
      arguments: { query: `synthetic ${queryOrdinal}` },
    },
  ],
  finishReason: 'tool_calls',
});
