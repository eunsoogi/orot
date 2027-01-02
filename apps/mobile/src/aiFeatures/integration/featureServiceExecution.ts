import type { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import { bindScopedAppReadsWithResults } from './scopedAppReads';
import type { DeclaredResultTool } from '../../conversationTools/declaredToolResults';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { createExternalConversationEvidence } from './externalConversationEvidence';
import {
  analysisWorkflowBudget,
  EVIDENCE_WORKFLOW_BUDGET,
} from '../../agent/evidenceWorkflowBudget';
import { providerDiagnostic } from '../../providers/diagnostics';
import type {
  EvidenceLocalDays,
  EvidenceReference,
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import { createLocalEvidenceSearchTool } from './evidenceSearchTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { LocalEvidenceSnapshot } from './evidenceSnapshot';
import { privateEvidenceRagForTurn } from './privateEvidenceRag';
import { requireSelectedAi } from './provider';
import { withNativeHealthDayMinimum } from '../../conversationTools/healthContextToolDefinition';
import { bindHealthContextTool } from './bindHealthContextTool';
import { evidenceConsentScope } from './evidenceConsentScope';
import { createConversationDocumentTool } from './conversationDocumentTool';
import {
  indexChangedFeatureEvidence,
  loadFeatureEvidenceSnapshot,
  loadFeatureMemorySnapshot,
} from './featureEvidenceSnapshot';

/** Keeps tool scope and provider payloads identical across the owned AI routes. */
export function toolsFor(
  snapshot: LocalEvidenceSnapshot | undefined,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  localResultLimit?: number,
  healthOverview = false,
  feature: 'disease' | 'rag' = 'disease',
  scopedRun?: ScopedHealthRun,
) {
  // Every feature that offers these lookups gets the private index from here.
  const rag = privateEvidenceRagForTurn(data.rag, registry);
  const healthContext = bindHealthContextTool(
    data,
    registry,
    feature,
    scopedRun,
  );
  return [
    ...(healthContext ? [healthContext] : []),
    createLocalEvidenceSearchTool({
      id: appDataReads.personal,
      sourceKind: 'personal_record',
      maxResults: localResultLimit,
      snapshot,
      registry,
      allowHealthOverview: healthOverview,
      observeRankedSearch: feature === 'rag',
      rag,
      prepareChunks: (chunks, signal) =>
        indexChangedFeatureEvidence(rag, { chunks }, signal),
      async loadSnapshot(query, request) {
        const scope = request.allowedScope;
        const next = await loadFeatureEvidenceSnapshot(
          data,
          registry,
          request.signal,
          query,
          {
            ...(request.input.view === 'health_overview'
              ? { selection: 'health_overview' as const }
              : {}),
            ...(scope.sourceIds
              ? { sourceIds: registry.localSourceIds(scope.sourceIds) }
              : {}),
            ...(scope.timeRange ? { timeRange: scope.timeRange } : {}),
            ...(scope.localDays ? { localDays: scope.localDays } : {}),
          },
          // Ordinary raw search never sends reviewed-memory items. Keep the
          // cross-store identifier scan, but materialize only its own sources.
          feature === 'rag' && request.input.view !== 'health_overview',
          scopedRun,
        );
        // Overview selection is SQL-ordered by topic and does not use embedding ranking.
        if (request.input.view === 'health_overview')
          providerDiagnostic(feature, 'data', 'overview_selected');
        return next;
      },
    }),
    createLocalEvidenceSearchTool({
      id: appDataReads.memory,
      sourceKind: 'reviewed_memory',
      maxResults: localResultLimit,
      snapshot,
      rag,
      prepareChunks: (chunks, signal) =>
        indexChangedFeatureEvidence(rag, { chunks }, signal),
      async loadSnapshot(_query, request) {
        const next = await loadFeatureMemorySnapshot(
          data,
          registry,
          request.signal,
          scopedRun,
        );
        return next;
      },
    }),
    // Conversation only, and last so existing tool positions stay stable:
    // imported documents are reachable without guessing their words.
    ...(feature === 'rag'
      ? [createConversationDocumentTool(data, registry, scopedRun)]
      : []),
  ] as const;
}

export function executionOptions(input: {
  readonly selected: ReturnType<typeof requireSelectedAi>;
  readonly operationRunId: string;
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly tools: readonly EvidenceSearchTool[];
  /** The other offered tools, each with the result it declares. */
  readonly declaredResultTools?: readonly DeclaredResultTool[];
  readonly external?: Pick<
    ReturnType<typeof createExternalConversationEvidence>,
    'validates'
  > & {
    readonly usesPublicWeb?: boolean;
  };
  readonly consentPurpose:
    'symptom_summary' | 'disease_hypotheses' | 'record_conversation';
  /** A period-bound feature limits every tool read to this range. */
  readonly timeRange?: {
    readonly fromInclusive: string;
    readonly toExclusive: string;
  };
  /** The days of that range, for records that have a date and no time. */
  readonly localDays?: EvidenceLocalDays;
}) {
  const generatedArtifacts = input.tools.some(
    tool => tool.sourceKind === 'generated_artifact',
  );
  const options = {
    execution: {
      operationRunId: input.operationRunId,
      providerId: input.selected.provider.id,
      modelId: input.selected.modelId,
      recipient: input.selected.recipient,
      remoteProcessing: input.selected.remoteProcessing,
      consentScope: evidenceConsentScope({
        purpose: input.consentPurpose,
        generatedArtifacts,
        external: Boolean(input.external),
        publicWeb: Boolean(input.external?.usesPublicWeb),
      }),
      allowedScope: {
        sourceKinds: [
          'personal_record' as const,
          'reviewed_memory' as const,
          ...(generatedArtifacts ? (['generated_artifact'] as const) : []),
          ...(input.external ? (['external_medical'] as const) : []),
        ],
        ...(input.timeRange ? { timeRange: input.timeRange } : {}),
        ...(input.localDays ? { localDays: input.localDays } : {}),
      },
      // Both local and literature tools need time for retrieval plus a cited answer.
      budget:
        input.consentPurpose === 'record_conversation'
          ? EVIDENCE_WORKFLOW_BUDGET
          : analysisWorkflowBudget(input.selected.option),
    },
    provider: input.selected.provider,
    // This is the guided text workflow; Live consumes the original raw tool bundle.
    tools:
      input.consentPurpose !== 'symptom_summary' &&
      input.selected.provider.capabilities.nativeToolIntegerMinimum === true
        ? input.tools.map(withNativeHealthDayMinimum)
        : input.tools,
    declaredResultTools: input.declaredResultTools,
    consent: input.consent,
    revalidateEvidence: bindFeatureEvidenceRevalidation(input),
  };
  return { ...options, ...bindScopedAppReadsWithResults(options) };
}

/** Reprove source ownership with the same registry and external validator. */
export function bindFeatureEvidenceRevalidation(
  input: Pick<Parameters<typeof executionOptions>[0], 'registry' | 'external'>,
) {
  return (
    references: readonly EvidenceReference[],
    signal: AbortSignal,
  ): Promise<boolean> => {
    if (signal.aborted) return Promise.resolve(false);
    // A completed empty lookup has no source revision to invalidate. Coverage
    // and task grounding still decide whether this evidence can support an answer.
    if (references.length === 0) return Promise.resolve(true);
    const external = references.filter(
      reference => reference.sourceKind === 'external_medical',
    );
    if (external.some(reference => !input.external?.validates(reference)))
      return Promise.resolve(false);
    const local = references.filter(
      reference => reference.sourceKind !== 'external_medical',
    );
    return local.length
      ? input.registry.revalidateEvidence(local, signal)
      : Promise.resolve(true);
  };
}
