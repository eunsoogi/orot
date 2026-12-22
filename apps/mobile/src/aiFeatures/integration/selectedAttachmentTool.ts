import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import { jsonByteLength } from './evidenceUtils';

function parseQuery(value: unknown) {
  if (
    typeof value !== 'object' ||
    !value ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1
  )
    return undefined;
  const { query } = value as Record<string, unknown>;
  return typeof query === 'string' && query.trim() && query.length <= 240
    ? { query }
    : undefined;
}

/** A local reader for content attached to this turn. The query never selects
 * anything: the reader returns the whole attachment or refuses. */
export function selectedAttachmentTool(input: {
  readonly id: string;
  readonly description: string;
  readonly protectedCurrent: () => Promise<boolean>;
  readonly read: (signal: AbortSignal) => Promise<readonly EvidenceItem[]>;
}): EvidenceSearchTool {
  const { id, description, protectedCurrent, read } = input;
  return {
    id,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: { query: { type: 'string', minLength: 1, maxLength: 240 } },
    },
    parseInput: parseQuery,
    async search(request) {
      const valid = async (demand: AbortSignal) =>
        !demand.aborted && (await protectedCurrent()) && !demand.aborted;
      if (
        !parseQuery(request.input) ||
        !request.allowedScope.sourceKinds.includes('personal_record') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1 ||
        !(await valid(request.signal))
      )
        throw new Error('The attachment scope is no longer current.');
      const items = await read(request.signal);
      if (
        items.length > request.resultLimit ||
        (request.executionLimits !== 'unbounded' &&
          (!Number.isSafeInteger(request.maxPayloadBytes) ||
            jsonByteLength(items) + 1024 > request.maxPayloadBytes)) ||
        !(await valid(request.signal))
      )
        throw new Error(
          'The attachment does not fit the permitted evidence payload.',
        );
      return {
        items: [...items],
        conflicts: [],
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps: [],
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
          },
        ],
      };
    },
  };
}
