import { bindScopedAppReads } from './scopedAppReads';
import { appDataReads } from '../../conversationTools/appDataReads';
import { guardTypedHeartRateProvider } from './typedHeartRateProviderGuard';
import {
  hasTypedHeartRateSource,
  type TypedHeartRateDispatch,
} from './typedHeartRateReusePolicy';
import type { createExternalConversationEvidence } from './externalConversationEvidence';
import {
  analysisWorkflowBudget,
  EVIDENCE_WORKFLOW_BUDGET,
} from '../../agent/evidenceWorkflowBudget';
import { providerDiagnostic } from '../../providers/diagnostics';
import type {
  EvidenceReference,
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import { createLocalEvidenceSearchTool } from './evidenceSearchTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { LocalEvidenceSnapshot } from './evidenceSnapshot';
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
) {
  const healthContext = bindHealthContextTool(data, registry, feature);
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
      rag: data.rag,
      prepareChunks: (chunks, signal) =>
        indexChangedFeatureEvidence(data, { chunks }, signal),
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
          },
          // Ordinary raw search never sends reviewed-memory items. Keep the
          // cross-store identifier scan, but materialize only its own sources.
          feature === 'rag' && request.input.view !== 'health_overview',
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
      rag: data.rag,
      prepareChunks: (chunks, signal) =>
        indexChangedFeatureEvidence(data, { chunks }, signal),
      async loadSnapshot(_query, request) {
        const next = await loadFeatureMemorySnapshot(
          data,
          registry,
          request.signal,
        );
        return next;
      },
    }),
    // Conversation only, and last so existing tool positions stay stable:
    // imported documents are reachable without guessing their words. The
    // Disease Possibility screen and Health Record Summary keep their own
    // document paths.
    ...(feature === 'rag'
      ? [createConversationDocumentTool(data, registry)]
      : []),
  ] as const;
}

export function executionOptions(input: {
  readonly selected: ReturnType<typeof requireSelectedAi>;
  readonly operationRunId: string;
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly tools: readonly EvidenceSearchTool[];
  readonly typedHeartRateDispatch?: TypedHeartRateDispatch;
  readonly external?: Pick<
    ReturnType<typeof createExternalConversationEvidence>,
    'validates'
  > & {
    readonly usesPublicWeb?: boolean;
  };
  readonly medicalExplanation?: boolean;
  readonly consentPurpose:
    'symptom_summary' | 'disease_hypotheses' | 'record_conversation';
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
      },
      // Both local and literature tools need time for retrieval plus a cited answer.
      budget:
        input.consentPurpose === 'record_conversation'
          ? EVIDENCE_WORKFLOW_BUDGET
          : analysisWorkflowBudget(input.selected.option),
    },
    provider: input.typedHeartRateDispatch
      ? guardTypedHeartRateProvider(
          input.selected.provider,
          input.typedHeartRateDispatch,
        )
      : input.selected.provider,
    // This is the guided text workflow; Live consumes the original raw tool bundle.
    tools:
      input.consentPurpose !== 'symptom_summary' &&
      input.selected.provider.capabilities.nativeToolIntegerMinimum === true
        ? input.tools.map(withNativeHealthDayMinimum)
        : input.tools,
    consent: input.consent,
    revalidateEvidence: bindFeatureEvidenceRevalidation(input),
  };
  return { ...options, tools: bindScopedAppReads(options) };
}

/** Reprove source ownership with the same registry and turn-scoped evidence grant. */
export function bindFeatureEvidenceRevalidation(
  input: Pick<
    Parameters<typeof executionOptions>[0],
    'registry' | 'external' | 'typedHeartRateDispatch'
  >,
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
    if (hasTypedHeartRateSource(local, input.registry)) {
      const dispatch = input.typedHeartRateDispatch;
      if (!dispatch) return Promise.resolve(false);
      const current = () => dispatch.revalidate(input.registry, local, signal);
      return current().then(
        async active =>
          active &&
          (await input.registry.revalidateEvidence(local, signal)) &&
          (await current()),
      );
    }
    return local.length
      ? input.registry.revalidateEvidence(local, signal)
      : Promise.resolve(true);
  };
}
