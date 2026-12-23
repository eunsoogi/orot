import { createDirectVisitToolSeed } from './directVisitToolSeed';
import { appDataReads } from '../../conversationTools/appDataReads';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { queryInput } from '../../conversationTools/evidenceSearchQuery';
import { correctableVisitQuery } from './visitReadCorrection';
import { visitConversationToolId } from './conversationEvidenceTool';
import type {
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchRuntime,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import {
  visitQuestionEvidenceIdentityKey,
  type VisitQuestionEvidenceAliases,
} from './evidenceAliases';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type { VisitQuestionSearchSource } from './evidenceSearch';

function searchInput(
  request: EvidenceSearchRequest,
  maxEvidenceItems: number,
): { readonly query: string; readonly limit: number } {
  const parsed = queryInput(request.input, false);
  const query = parsed?.query;
  if (typeof query !== 'string')
    throw new Error('The visit-question search query was invalid.');
  const limit = request.resultLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > maxEvidenceItems) {
    throw new Error('The visit-question search limit was invalid.');
  }
  return { query, limit };
}

/** Out-of-scope requests return no records and a stated gap without reading local storage. */
function outOfScopeBatch(
  sourceKind: VisitQuestionSearchSource,
  request: EvidenceSearchRequest,
  resultLimit: number,
  reason: string,
): EvidenceBatch {
  const { timeRange } = request.allowedScope;
  return {
    items: [],
    coverage: [
      {
        sourceKind,
        searchedSourceIds: [],
        ...(timeRange ? { requestedTimeRange: timeRange } : {}),
        gaps: [reason],
        truncated: false,
        resultLimit,
        returnedCount: 0,
      },
    ],
    conflicts: [],
  };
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
    documentsOnly?: boolean,
  ) => Promise<VisitQuestionEvidenceCollection>;
  readonly initialEvidenceCount: number;
  readonly maxEvidenceItems: number;
  readonly onDevice?: boolean;
  readonly toolCalling?: boolean;
  readonly healthContextTool?: EvidenceSearchTool;
  readonly notePeriodEvidence?: (item: EvidenceBatch['items'][number]) => void;
  readonly generatedTools?: readonly EvidenceSearchTool[];
}): readonly EvidenceSearchTool[] {
  const knownReferences = new Set(
    input.aliases.batch.items.map(visitQuestionEvidenceIdentityKey),
  );
  const seed = createDirectVisitToolSeed(input.aliases);
  // All model-selected tools share the same alias identity and deduplication boundary.
  const aliasBatch = (
    value: EvidenceBatch,
    alreadyRedacted = false,
    periodRead = false,
  ): EvidenceBatch => {
    const aliased = seed.aliasBatch(value, alreadyRedacted, periodRead);
    const items = aliased.items.filter(item => {
      const key = visitQuestionEvidenceIdentityKey(item);
      if (knownReferences.has(key) || (periodRead && seed.exact(item, value)))
        return false;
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
    documentsOnly = false,
  ): EvidenceSearchTool => ({
    id: documentsOnly
      ? appDataReads.documents
      : sourceKind === 'personal_record'
        ? appDataReads.personal
        : appDataReads.memory,
    sourceKind,
    execution: 'local_read_only',
    ...correctableVisitQuery(sourceKind),
    ...(documentsOnly && {
      description:
        'Browse imported medical documents by topic or title. Only confirmed exam dates establish timing. Keep undated excerpts separate from trends.',
    }),
    async search(request, runtime) {
      seed.clearKnownRepeat();
      const { query, limit } = searchInput(request, input.maxEvidenceItems);
      if (request.signal.aborted)
        throw new Error('The visit-question evidence search was cancelled.');
      if (!request.allowedScope.sourceKinds.includes(sourceKind))
        return outOfScopeBatch(
          sourceKind,
          request,
          limit,
          'visit_search_source_kind_outside_authorized_scope',
        );
      if (
        request.allowedScope.sourceIds !== undefined ||
        request.allowedScope.timeRange !== undefined
      )
        return outOfScopeBatch(
          sourceKind,
          request,
          limit,
          'visit_search_scope_outside_authorized_bounds',
        );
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

      const searched =
        documentsOnly || sourceKind === 'reviewed_memory'
          ? await input.searchEvidence(
              query,
              maxEvidenceItems,
              sourceKind,
              request.signal,
              runtime,
              ...(documentsOnly ? ([true] as const) : ([] as const)),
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
  const extras = input.generatedTools ?? [];
  const has = (id: string) => extras.some(tool => tool.id === id);
  // None of the Visit settings policies admits external_medical results.
  // A separate recipient grant for preflight cannot widen this model input.
  const offer = offerConversationTools({
    feature: 'visit-questions',
    model: { onDevice: !!input.onDevice, toolCalling: !!input.toolCalling },
    searchConsent: [],
    contains: [
      ...(period ? ['health-context-source' as const] : []),
      ...(has(appDataReads.generated) ? ['summary-catalog' as const] : []),
      ...(has(appDataReads.conversation)
        ? ['conversation-catalog' as const]
        : []),
      ...(has(appDataReads.research) ? ['research-catalog' as const] : []),
      ...(extras.some(tool => tool.sourceKind === 'generated_artifact')
        ? ['artifact-catalog' as const]
        : []),
    ],
  });
  const tools: EvidenceSearchTool[] = [
    ...(period
      ? [seed.wrapPeriod(period, aliasBatch, input.notePeriodEvidence)]
      : []),
    search('personal_record'),
    search('reviewed_memory'),
    search('personal_record', true),
    // Artifact tools have already redacted storage IDs and expose opaque source tokens for detail lookup.
    ...extras.map(tool => ({
      ...tool,
      async search(
        request: EvidenceSearchRequest,
        runtime?: EvidenceSearchRuntime,
      ) {
        seed.clearKnownRepeat();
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
  // The separately authorized photo/meal reader is not a catalog read.
  return seed.attach([
    ...offer.select(tools),
    ...tools.filter(tool => tool.id === visitConversationToolId),
  ]);
}
