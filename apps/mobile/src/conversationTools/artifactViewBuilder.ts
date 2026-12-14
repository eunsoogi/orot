import type {
  EvidenceBatch,
  EvidenceCoverage,
  EvidenceReference,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { JsonValue } from '@orot/model-runtime';
import type {
  EvidenceSourceDocument,
  EvidenceSourceReadResult,
} from '../aiFeatures/integration/evidenceSourceDocument';

/** Shape an explicit read-only tool view; the caller still owns admission, reads and registration. */
export function parseArtifactView(
  base: EvidenceSearchTool,
  select: (view: JsonValue) => JsonValue | undefined,
): EvidenceSearchTool['parseInput'] {
  return value => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('view' in value)
    )
      return base.parseInput(value);
    const view = select(value.view as JsonValue);
    if (view === undefined) return base.parseInput(value);
    if (Object.keys(value).some(key => key !== 'query' && key !== 'view'))
      return undefined;
    const plain = base.parseInput({
      query: 'query' in value ? value.query : undefined,
    });
    return plain ? { ...plain, view } : undefined;
  };
}

export function artifactViewBatch(
  items: EvidenceBatch['items'],
  coverage: (searchedSourceIds: string[]) => EvidenceCoverage,
): EvidenceBatch {
  return {
    items,
    coverage: [coverage(items.map(item => item.sourceId))],
    conflicts: [],
  };
}

export function artifactViewCoverage(
  items: EvidenceBatch['items'],
  sourceKind: EvidenceCoverage['sourceKind'],
  resultLimit: number,
  emptyGap: string,
): EvidenceBatch {
  return artifactViewBatch(items, searchedSourceIds => ({
    sourceKind,
    searchedSourceIds,
    gaps: items.length ? [] : [emptyGap],
    truncated: false,
    resultLimit,
    returnedCount: items.length,
    // Unavailable evidence stays visible to the model without blocking other evidence.
    ...(items.length ? {} : { unavailable: true }),
  }));
}

/** Request shape only; the caller still owns, admits, and performs each read. */
export function rejectsGeneratedArtifactViewRequest(
  request: Parameters<EvidenceSearchTool['search']>[0],
): boolean {
  return Boolean(
    rejectsGeneratedArtifactViewScope(request.allowedScope) ||
    !Number.isSafeInteger(request.resultLimit) ||
    request.resultLimit < 1 ||
    request.resultLimit > 8 ||
    (request.executionLimits !== 'unbounded' &&
      (!Number.isSafeInteger(request.maxPayloadBytes) ||
        request.maxPayloadBytes < 2048)),
  );
}

export function generatedArtifactViewReference(
  metadata: { readonly id: string; readonly revision: string },
  type: string,
  view: string,
): EvidenceReference {
  return {
    sourceKind: 'generated_artifact',
    sourceId: metadata.id,
    evidenceId: metadata.id,
    sourceRevision: metadata.revision,
    evidenceRevision: metadata.revision,
    locator: { kind: 'generated_artifact', type, view },
    effectiveTime: null,
    reviewState: 'unreviewed',
  };
}

type ConversationDocument = Extract<
  EvidenceSourceDocument,
  { readonly conversation: unknown }
>;

export function availableConversationArtifactView(
  fresh: Pick<ConversationDocument, 'metadata' | 'sources' | 'sourceStatus'> & {
    readonly content: ConversationDocument['conversation'];
  },
): EvidenceSourceReadResult {
  return {
    status: 'available',
    document: {
      sourceKind: 'generated_artifact',
      metadata: fresh.metadata,
      conversation: fresh.content,
      sources: fresh.sources,
      sourceStatus: fresh.sourceStatus,
    },
  };
}

type ViewRequest = Parameters<EvidenceSearchTool['search']>[0];

export function rejectsGeneratedArtifactViewScope(
  scope: ViewRequest['allowedScope'],
): boolean {
  return Boolean(
    !scope.sourceKinds.includes('generated_artifact') ||
    scope.sourceIds ||
    scope.timeRange,
  );
}

type FreshConversationView = Parameters<
  typeof availableConversationArtifactView
>[0];

function conversationArtifactViewEntry(input: {
  readonly metadata: FreshConversationView['metadata'];
  readonly view: string;
  readonly content: string;
  readonly validate: (signal: AbortSignal) => Promise<boolean>;
  readonly confirm: (signal: AbortSignal) => Promise<boolean>;
  readonly read: (
    id: string,
    signal: AbortSignal,
  ) => Promise<FreshConversationView | null | undefined>;
}): Parameters<LocalEvidenceReferenceRegistry['add']>[0] {
  const { metadata, confirm, read } = input;
  return {
    reference: generatedArtifactViewReference(
      metadata,
      'conversation_turn',
      input.view,
    ),
    content: input.content,
    validate: input.validate,
    async readSource(signal) {
      if (!(await confirm(signal))) return { status: 'changed' };
      const fresh = await read(metadata.id, signal);
      if (
        !fresh ||
        fresh.metadata.revision !== metadata.revision ||
        fresh.sourceStatus !== 'current' ||
        !(await confirm(signal))
      )
        return { status: 'changed' };
      return availableConversationArtifactView(fresh);
    },
  };
}

export function registerConversationArtifactView(
  registry: LocalEvidenceReferenceRegistry,
  metadata: FreshConversationView['metadata'],
  view: string,
  prepared: {
    readonly content: string;
    readonly revalidate: (signal: AbortSignal) => Promise<boolean>;
  },
  discovery: {
    readonly read: (
      id: string,
      signal: AbortSignal,
    ) => Promise<FreshConversationView | null | undefined>;
  },
) {
  return registry.add(
    conversationArtifactViewEntry({
      metadata,
      view,
      content: prepared.content,
      validate: prepared.revalidate,
      confirm: signal => prepared.revalidate(signal),
      read: (id, signal) => discovery.read(id, signal),
    }),
  );
}

/** Binds presentation only; resultLimit is read when the batch is produced. */
export function generatedArtifactViewBatch(
  request: ViewRequest,
  emptyGap: string,
) {
  return (items: EvidenceBatch['items']): EvidenceBatch =>
    artifactViewCoverage(
      items,
      'generated_artifact',
      request.resultLimit,
      emptyGap,
    );
}

/** Complete this view using the caller's existing admission callbacks. The last
 * check and synchronous registration stay in the same continuation. */
export async function completeConversationArtifactView(input: {
  readonly current: () => boolean;
  readonly confirm: () => Promise<boolean>;
  readonly batch: ReturnType<typeof generatedArtifactViewBatch>;
  readonly registry: () => Parameters<
    typeof registerConversationArtifactView
  >[0];
  readonly metadata: Parameters<typeof registerConversationArtifactView>[1];
  readonly view: string;
  readonly prepared: Parameters<typeof registerConversationArtifactView>[3];
  readonly discovery: Parameters<typeof registerConversationArtifactView>[4];
}): Promise<EvidenceBatch> {
  const {
    current,
    confirm,
    batch,
    registry,
    metadata,
    view,
    prepared,
    discovery,
  } = input;
  if (!current() || !(await confirm()) || !current()) return batch([]);
  return batch([
    registerConversationArtifactView(
      registry(),
      metadata,
      view,
      prepared,
      discovery,
    ),
  ]);
}

/** Identifies an explicit view without performing admission or touching a reader. */
export function bindGeneratedArtifactViewRequest(
  view: string,
  input: { readonly operationRunId: string; current(): boolean },
  emptyGap: string,
) {
  return (request: ViewRequest) => {
    if (request.input.view !== view) return undefined;
    return {
      current: () =>
        !request.signal.aborted &&
        input.current() &&
        request.operationRunId === input.operationRunId,
      batch: generatedArtifactViewBatch(request, emptyGap),
    };
  };
}
