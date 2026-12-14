import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceReference,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { jsonByteLength } from './evidenceUtils';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

/** Match the stock generated-artifact query parser without sharing mutable schema objects. */
export function pagedArtifactQuerySchema(): JsonObject {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 240 },
      cursor: { type: 'string', maxLength: 64 },
    },
  };
}

export function pagedArtifactReference(
  metadata: {
    readonly id: string;
    readonly revision: string;
    readonly type: string;
  },
  effectiveTime: () => EvidenceReference['effectiveTime'],
  reviewState: EvidenceReference['reviewState'],
): EvidenceReference {
  return {
    sourceKind: 'generated_artifact',
    sourceId: metadata.id,
    sourceRevision: metadata.revision,
    evidenceId: metadata.id,
    evidenceRevision: metadata.revision,
    locator: { kind: 'generated_artifact', type: metadata.type },
    effectiveTime: effectiveTime(),
    reviewState,
  };
}

/** Reject the same generated-artifact scope and bounded limits before discovery starts. */
export function rejectsPagedArtifactRequest(
  request: Parameters<EvidenceSearchTool['search']>[0],
): boolean {
  return Boolean(
    !request.allowedScope.sourceKinds.includes('generated_artifact') ||
    request.allowedScope.sourceIds ||
    request.allowedScope.timeRange ||
    !Number.isSafeInteger(request.resultLimit) ||
    request.resultLimit < 1 ||
    request.resultLimit > 8 ||
    (request.executionLimits !== 'unbounded' &&
      (!Number.isSafeInteger(request.maxPayloadBytes) ||
        request.maxPayloadBytes < 2048)),
  );
}

/** Only bounded readers reserve bytes for the evidence envelope, not the source itself. */
export function exceedsPagedArtifactPayload(
  items: () => readonly EvidenceItem[],
  request: {
    readonly executionLimits?: 'unbounded';
    readonly maxPayloadBytes: number;
  },
) {
  return (
    request.executionLimits !== 'unbounded' &&
    jsonByteLength(items()) > request.maxPayloadBytes - 1024
  );
}

/** Cursors, reads, and retention are owned by each tool; this only packs the output. */
export function pagedArtifactBatch(
  items: readonly EvidenceItem[],
  gaps: () => readonly string[],
  omitted: number,
  nextToken: string | undefined,
  resultLimit: () => number,
): EvidenceBatch {
  return {
    items,
    conflicts: [],
    coverage: [
      {
        sourceKind: 'generated_artifact',
        searchedSourceIds: items.map(item => item.sourceId),
        gaps: gaps(),
        truncated: Boolean(omitted || nextToken),
        selectionMethod: 'paged_retrieval',
        ...(nextToken ? { nextCursor: nextToken } : {}),
        resultLimit: resultLimit(),
        returnedCount: items.length,
      },
    ],
  };
}

/** Classify an already-read artifact without reading it or admitting it for a caller. */
export function classifyPagedArtifactRead<
  T extends {
    readonly metadata: { readonly revision: string };
    readonly sourceStatus: string;
  },
>(
  current: T | null | undefined,
  expected: { readonly revision: string },
  sourceStatus: string,
) {
  if (!current) return { status: 'missing' as const };
  if (
    current.metadata.revision !== expected.revision ||
    current.sourceStatus !== sourceStatus
  )
    return { status: 'changed' as const };
  return { status: 'available' as const, current };
}

type PagedArtifactSource = {
  readonly metadata: { readonly revision: string };
  readonly sourceStatus: string;
};

type PagedArtifactDocument = Extract<
  EvidenceSourceReadResult,
  { readonly status: 'available' }
>['document'];

/** Compose the caller-owned source read with the same revision/status validation and projection. */
export function pagedArtifactSourceReader<T extends PagedArtifactSource>(
  read: (signal: AbortSignal) => Promise<T | null | undefined>,
  expected: PagedArtifactSource['metadata'],
  sourceStatus: string,
  project: (current: T) => PagedArtifactDocument,
): (signal: AbortSignal) => Promise<EvidenceSourceReadResult> {
  return async signal => {
    const classification = classifyPagedArtifactRead(
      await read(signal),
      expected,
      sourceStatus,
    );
    if (classification.status !== 'available') return classification;
    return { status: 'available', document: project(classification.current) };
  };
}
