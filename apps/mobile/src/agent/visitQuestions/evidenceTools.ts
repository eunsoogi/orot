import {
  MEDICAL_DOCUMENT_SEARCH_GUIDANCE,
  MEDICAL_DOCUMENT_USE_GUIDANCE,
} from '../../healthEvidence/medicalDocumentGuidance';
import type {
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchRuntime,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import {
  visitQuestionEvidenceIdentityKey,
  type VisitQuestionEvidenceAliases,
} from './evidenceAliases';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type { VisitQuestionSearchSource } from './evidenceSearch';

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 240;

const QUERY_FIELD: JsonObject = {
  type: 'string',
  minLength: MIN_QUERY_LENGTH,
  maxLength: MAX_QUERY_LENGTH,
};

const QUERY_SCHEMA: JsonObject = {
  type: 'object',
  additionalProperties: false,
  required: ['query'],
  properties: { query: QUERY_FIELD },
};

// Apple's native schema cannot encode string-length bounds. The named field's
// description survives the serializer and still leaves enforcement to parseQuery.
const APPLE_QUERY_SCHEMA: JsonObject = {
  ...QUERY_SCHEMA,
  properties: {
    query: {
      ...QUERY_FIELD,
      description: `Use ${MIN_QUERY_LENGTH} to ${MAX_QUERY_LENGTH} characters after trimming surrounding spaces. For Korean, use a complete term containing at least ${MIN_QUERY_LENGTH} characters rather than a single character. Supply only the query field.`,
    },
  },
};

function parseQuery(value: unknown): JsonObject | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const query = typeof record.query === 'string' ? record.query.trim() : '';
  if (
    Object.keys(record).length !== 1 ||
    Object.keys(record)[0] !== 'query' ||
    query.length < MIN_QUERY_LENGTH ||
    query.length > MAX_QUERY_LENGTH
  ) {
    return undefined;
  }
  return { query };
}

function searchInput(
  request: EvidenceSearchRequest,
  maxEvidenceItems: number,
): { readonly query: string; readonly limit: number } {
  const parsed = parseQuery(request.input);
  const query = parsed?.query;
  if (typeof query !== 'string')
    throw new Error('The visit-question search query was invalid.');
  if (
    request.allowedScope.sourceIds !== undefined ||
    request.allowedScope.timeRange !== undefined
  ) {
    throw new Error('The visit-question search scope is unsupported.');
  }
  const limit = request.resultLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > maxEvidenceItems) {
    throw new Error('The visit-question search limit was invalid.');
  }
  return { query, limit };
}

function toolId(sourceKind: VisitQuestionSearchSource): string {
  return sourceKind === 'personal_record'
    ? 'visit-question-personal-record-search'
    : 'visit-question-reviewed-memory-search';
}

/** Keeps role-selected research on the local, source-kind allowlist and shared evidence budget. */
export function createVisitQuestionEvidenceSearchTools(input: {
  readonly aliases: VisitQuestionEvidenceAliases;
  readonly searchEvidence: (
    query: string,
    maxEvidenceItems: number,
    sourceKind: VisitQuestionSearchSource,
    signal: AbortSignal,
    runtime?: EvidenceSearchRuntime,
  ) => Promise<VisitQuestionEvidenceCollection>;
  readonly initialEvidenceCount: number;
  readonly maxEvidenceItems: number;
  readonly appleNativeQueryGuidance?: boolean;
  readonly healthContextTool?: EvidenceSearchTool;
  readonly notePeriodEvidence?: (item: EvidenceBatch['items'][number]) => void;
  readonly generatedTools?: readonly EvidenceSearchTool[];
}): readonly EvidenceSearchTool[] {
  const knownReferences = new Set(
    input.aliases.batch.items.map(visitQuestionEvidenceIdentityKey),
  );
  // All model-selected tools share the same alias identity and deduplication boundary.
  const aliasBatch = (
    value: EvidenceBatch,
    alreadyRedacted = false,
  ): EvidenceBatch => {
    const aliased = input.aliases.aliasBatch(value, alreadyRedacted);
    const items = aliased.items.filter(item => {
      const key = visitQuestionEvidenceIdentityKey(item);
      if (knownReferences.has(key)) return false;
      knownReferences.add(key);
      return true;
    });
    return {
      ...aliased,
      items,
      coverage: aliased.coverage.map(coverage => ({
        ...coverage,
        returnedCount: items.filter(
          item => item.sourceKind === coverage.sourceKind,
        ).length,
      })),
    };
  };
  const search = (
    sourceKind: VisitQuestionSearchSource,
  ): EvidenceSearchTool => ({
    id: toolId(sourceKind),
    sourceKind,
    execution: 'local_read_only',
    description:
      sourceKind === 'personal_record'
        ? 'Search current local health records and transcript evidence for a short query. Return only source-linked evidence from the allowed local records. ' +
          MEDICAL_DOCUMENT_SEARCH_GUIDANCE +
          MEDICAL_DOCUMENT_USE_GUIDANCE
        : 'Search source-linked Rememori memories. Preserve each item reviewState: user-stated entries are dated unreviewed statements, not verified diagnoses or current facts.',
    inputSchema: input.appleNativeQueryGuidance
      ? APPLE_QUERY_SCHEMA
      : QUERY_SCHEMA,
    parseInput: parseQuery,
    async search(request, runtime) {
      if (!request.allowedScope.sourceKinds.includes(sourceKind)) {
        throw new Error(
          'The requested local source kind is outside this workflow.',
        );
      }
      const { query, limit } = searchInput(request, input.maxEvidenceItems);
      const remaining =
        request.executionLimits === 'unbounded'
          ? limit
          : input.maxEvidenceItems - input.initialEvidenceCount;
      const maxEvidenceItems = Math.min(limit, remaining);
      if (maxEvidenceItems < 1) {
        throw new Error(
          'The visit-question workflow has no reserved research budget.',
        );
      }
      if (request.signal.aborted)
        throw new Error('The visit-question evidence search was cancelled.');

      const searched =
        sourceKind === 'reviewed_memory'
          ? await input.searchEvidence(
              query,
              maxEvidenceItems,
              sourceKind,
              request.signal,
              runtime,
            )
          : await input.searchEvidence(
              query,
              maxEvidenceItems,
              sourceKind,
              request.signal,
            );
      if (request.signal.aborted)
        throw new Error('The visit-question evidence search was cancelled.');

      return aliasBatch(searched.batch);
    },
  });

  const period = input.healthContextTool;
  let generatedCount = 0;
  return [
    ...(period
      ? [
          {
            ...period,
            search: async (request: EvidenceSearchRequest) => {
              const value = await period.search(request);
              if ('status' in value) return value;
              const aliased = aliasBatch(value);
              // Only this app-owned period adapter may vouch for its exact redacted output.
              for (const item of aliased.items)
                input.notePeriodEvidence?.(item);
              return aliased;
            },
          },
        ]
      : []),
    search('personal_record'),
    search('reviewed_memory'),
    // Artifact tools have already redacted storage IDs and expose opaque source tokens for detail lookup.
    ...(input.generatedTools ?? []).map(tool => ({
      ...tool,
      async search(
        request: EvidenceSearchRequest,
        runtime?: EvidenceSearchRuntime,
      ) {
        const remaining =
          request.executionLimits === 'unbounded'
            ? request.resultLimit
            : 3 - generatedCount;
        if (tool.sourceKind === 'generated_artifact' && remaining < 1)
          throw new Error(
            'The visit question has reached its generated parent limit.',
          );
        const result = await tool.search(
          tool.sourceKind === 'generated_artifact'
            ? {
                ...request,
                resultLimit: Math.min(request.resultLimit, remaining),
              }
            : request,
          runtime,
        );
        if ('status' in result) return result;
        const aliased = aliasBatch(result, true);
        if (tool.sourceKind === 'generated_artifact')
          generatedCount += aliased.items.length;
        return aliased;
      },
    })),
  ];
}
