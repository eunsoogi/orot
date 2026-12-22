import { MEDICAL_DOCUMENT_SEARCH_GUIDANCE } from '../healthEvidence/medicalDocumentGuidance';
import type { JsonObject } from '@orot/model-runtime';

/** Bounds model-selected query text before any local record read. */
export const plainQuerySchema: JsonObject = {
  type: 'object',
  required: ['query'],
  properties: { query: { type: 'string', minLength: 1, maxLength: 1000 } },
  additionalProperties: false,
};

export const querySchema: JsonObject = {
  ...plainQuerySchema,
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 1000 },
    view: {
      type: 'string',
      enum: ['health_overview'],
      description:
        'Use for a bounded recent overview across medications, doses, measurements, activity, sleep, symptoms and recording transcripts instead of relevance ranking of individual records.',
    },
  },
  additionalProperties: false,
};

export function queryInput(
  value: unknown,
  allowOverview = true,
): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(key => key !== 'query' && key !== 'view') ||
    (record.view !== undefined && record.view !== 'health_overview') ||
    (record.view !== undefined && !allowOverview) ||
    typeof record.query !== 'string' ||
    record.query.trim().length === 0 ||
    record.query.trim().length > 1000
  ) {
    return undefined;
  }
  return {
    query: record.query.trim(),
    ...(record.view ? { view: record.view } : {}),
  };
}

/** Share the model contract while each owner retains its protected reader. */
export function localQueryDefinition(
  sourceKind: string,
  allowOverview = false,
) {
  return {
    description:
      sourceKind === 'personal_record'
        ? 'Search local medication registrations and doses, health measurements, activity, sleep, symptoms, visits, transcripts and user-entered historical health notes. Transcripts or photos are not prerequisites. ' +
          MEDICAL_DOCUMENT_SEARCH_GUIDANCE +
          (allowOverview
            ? 'For a general health summary choose view=health_overview to retrieve bounded recent facts across health topics in one read. '
            : '') +
          'Otherwise specify the desired record types in query for relevance ranking. A partial result never establishes that omitted records do not exist.'
        : 'Search current, reviewed local memory relevant to the question.',
    inputSchema: allowOverview ? querySchema : plainQuerySchema,
    parseInput: (value: unknown) => queryInput(value, allowOverview),
  };
}

/**
 * Keeps the SQL page order (query-word score, then exam date, date-unknown
 * last). A broad request shares no words with an excerpt, so a lexical or
 * vector re-rank could drop every excerpt; the page is already bounded.
 */
export const sqlPageOrder = {
  search: async <T>(_query: string, chunks: readonly T[], limit?: number) =>
    chunks.slice(0, limit ?? chunks.length).map((chunk, index) => ({
      chunk,
      score: 1 / (index + 1),
      lexicalRank: index + 1,
      vectorRank: null,
    })),
};
