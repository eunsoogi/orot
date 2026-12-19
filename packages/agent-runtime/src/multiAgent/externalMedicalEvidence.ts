import {
  createExternalMedicalAuthorization,
  unreadLiteratureBatch,
} from './externalMedicalAuthorization';
import type { JsonObject } from '@orot/model-runtime';
import { isSourceAllowed } from './evidence';
import {
  EUROPE_PMC_QUERY_GUIDANCE,
  EUROPE_PMC_SOURCE_ID,
  EUROPE_PMC_TOOL_ID,
} from './literatureQueryGuidance';
import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceSearchRequest,
  EvidenceSearchTool,
  ExternalMedicalQueryConsentPort,
} from './contracts';

export interface EuropePmcAdapterPublication {
  readonly provider: 'Europe PMC';
  readonly recordId: string;
  readonly source: string;
  readonly title: string;
  readonly authors: string | null;
  readonly journal: string | null;
  readonly publicationDate: string | null;
  readonly updatedDate: string | null;
  readonly abstract: string | null;
  readonly originalUrl: string;
  readonly retrievedAt: string;
}

export type EuropePmcAdapterSearchResult =
  | { readonly status: 'available'; readonly publications: readonly EuropePmcAdapterPublication[] }
  | { readonly status: 'empty' }
  | { readonly status: 'consent_required' }
  | { readonly status: 'unavailable' };

// This structural port lets the runtime adapt the app's Europe PMC service without importing UI code.
export interface EuropePmcEvidenceServicePort {
  search(
    query: string,
    options: {
      readonly externalQueryConsented: boolean;
      readonly signal?: AbortSignal;
      readonly toolCall?: { readonly operationRunId: string; readonly callId: string };
    },
  ): Promise<EuropePmcAdapterSearchResult>;
}

const MAX_QUERY_LENGTH = 240;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;
const IDENTIFIER = /^[A-Za-z0-9._-]{1,80}$/u;

const querySchema: JsonObject = {
  type: 'object',
  required: ['query'],
  properties: {
    query: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_QUERY_LENGTH,
      // The same guidance reaches prompt-only and guided providers before exact-query consent.
      description: EUROPE_PMC_QUERY_GUIDANCE,
    },
  },
  additionalProperties: false,
};

function parseQuery(value: unknown): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || typeof record.query !== 'string') return undefined;
  const query = record.query.trim();
  return query.length > 0 && query.length <= MAX_QUERY_LENGTH ? { query } : undefined;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function optionalDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
    ? value
    : null;
}

function retrievalInstant(value: unknown): string | undefined {
  if (typeof value !== 'string' || !ISO_INSTANT.test(value)) return undefined;
  const parsed = Date.parse(value);
  // Date.parse normalizes impossible calendar days, so verify the UTC date and time round-trip.
  return Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19)
    ? value
    : undefined;
}

function normalizePublication(value: EuropePmcAdapterPublication): EvidenceItem | undefined {
  const source =
    typeof value.source === 'string' && IDENTIFIER.test(value.source) ? value.source : '';
  const recordId =
    typeof value.recordId === 'string' && IDENTIFIER.test(value.recordId) ? value.recordId : '';
  const title = optionalText(value.title);
  const retrievedAt = retrievalInstant(value.retrievedAt);
  if (value.provider !== 'Europe PMC' || !source || !recordId || !title || !retrievedAt) {
    return undefined;
  }
  const originalUrl = `https://europepmc.org/article/${encodeURIComponent(source)}/${encodeURIComponent(recordId)}`;
  if (value.originalUrl !== originalUrl) return undefined;

  const publicationDate = optionalDate(value.publicationDate);
  const updatedDate = optionalDate(value.updatedDate);
  const authors = optionalText(value.authors);
  const journal = optionalText(value.journal);
  const abstract = optionalText(value.abstract);
  const revisionBasis = updatedDate ? 'provider_updated_date' : 'retrieval_snapshot';
  const evidenceRevision = updatedDate ? `updated:${updatedDate}` : `retrieved:${retrievedAt}`;

  return {
    sourceKind: 'external_medical',
    sourceId: EUROPE_PMC_SOURCE_ID,
    sourceRevision: `retrieved:${retrievedAt}`,
    evidenceId: `${source}:${recordId}`,
    evidenceRevision,
    locator: {
      provider: 'Europe PMC',
      title,
      source,
      recordId,
      originalUrl,
      publicationDate,
      updatedDate,
      retrievedAt,
      revisionBasis,
    },
    effectiveTime: publicationDate,
    reviewState: 'unknown',
    content: [
      // These limits describe the fields retrieved in this search, not the publication's availability or status.
      `Access: ${abstract ? 'title, bibliography and abstract' : 'title and bibliography only'}`,
      'Full text: not retrieved',
      'Publication and retraction status: not checked by this adapter',
      `Title: ${title}`,
      `Authors: ${authors ?? 'unavailable'}`,
      `Journal: ${journal ?? 'unavailable'}`,
      `Publication date: ${publicationDate ?? 'unavailable'}`,
      `Provider update date: ${updatedDate ?? 'unavailable'}`,
      `Abstract: ${abstract ?? 'unavailable'}`,
      `Original source: ${originalUrl}`,
      `Retrieved at: ${retrievedAt}`,
    ].join('\n'),
  };
}

function unavailableScope(request: EvidenceSearchRequest): boolean {
  return (
    request.allowedScope.timeRange !== undefined ||
    !isSourceAllowed(request.allowedScope, 'external_medical', EUROPE_PMC_SOURCE_ID)
  );
}

function toEvidenceBatch(
  publications: readonly EuropePmcAdapterPublication[],
  resultLimit: number,
  optionalLiterature: boolean,
): EvidenceBatch {
  const candidates = publications.slice(0, resultLimit);
  // Track missingness from the provider field; abstract wording may contain the display label.
  const normalized = candidates.map((publication) => ({
    item: normalizePublication(publication),
    hasAbstract: optionalText(publication.abstract) !== null,
  }));
  const items = normalized
    .map(({ item }) => item)
    .filter((item): item is EvidenceItem => item !== undefined);
  // Bibliography is not readable clinical evidence. Only the opted-in report can
  // use its current local sources when every returned hit is bibliographic-only.
  if (
    optionalLiterature &&
    normalized.length > 0 &&
    publications.length === normalized.length &&
    normalized.every(({ item, hasAbstract }) => item !== undefined && !hasAbstract)
  )
    return unreadLiteratureBatch(resultLimit, 'bibliography-only');
  const gaps: string[] = [];
  if (items.length < candidates.length) {
    gaps.push('Some Europe PMC results were omitted because their citation metadata was invalid.');
  }
  if (normalized.some(({ item, hasAbstract }) => item !== undefined && !hasAbstract)) {
    gaps.push('An abstract was unavailable for one or more Europe PMC results.');
  }
  return {
    items,
    coverage: [
      {
        sourceKind: 'external_medical',
        searchedSourceIds: [EUROPE_PMC_SOURCE_ID],
        gaps,
        // The service returns at most five results and does not expose a total count.
        truncated: publications.length >= resultLimit,
        resultLimit,
        returnedCount: items.length,
      },
    ],
    conflicts: [],
  };
}

/** Adapts the app's query-only literature service into an explicit-consent researcher tool. */
export function createEuropePmcEvidenceSearchTool(options: {
  readonly service: EuropePmcEvidenceServicePort;
  readonly consent: ExternalMedicalQueryConsentPort;
  readonly retainUnavailableCoverage?: true;
}): EvidenceSearchTool {
  const prepareAuthorizedSearch = createExternalMedicalAuthorization({
    ...options,
    parse: parseQuery,
    unavailable: unavailableScope,
    toBatch: (publications, limit) =>
      toEvidenceBatch(publications, limit, options.retainUnavailableCoverage === true),
  });
  return {
    id: EUROPE_PMC_TOOL_ID,
    sourceKind: 'external_medical',
    execution: 'external_read_only',
    description:
      'Search Europe PMC for a short publication query after separate user permission to send medical-search terms to this destination. Results include original links and publication/update provenance.',
    inputSchema: querySchema,
    parseInput: parseQuery,
    prepareAuthorizedSearch,
    async search(request) {
      const prepared = await prepareAuthorizedSearch(request);
      return prepared.status === 'authorized' ? prepared.dispatch() : prepared;
    },
  };
}
