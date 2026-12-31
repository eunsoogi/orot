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
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import { deletedWhileAsked } from './deletedWhileAsked';
import type { DialogueReads } from './answerReads';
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
  // Every feature that offers these lookups gets the private index from here.
  const rag = privateEvidenceRagForTurn(data.rag, registry);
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
        );
        return next;
      },
    }),
    // Conversation only, and last so existing tool positions stay stable:
    // imported documents are reachable without guessing their words.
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
  /** From the app's own records. */
  readonly holdRecords?: AiFeatureLocalData['holdRecords'];
  /** The earlier answers and the report that the request also holds. */
  readonly dialogue?: () => DialogueReads;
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
    // Settings answer at once. Without a question the request goes on with
    // what it read.
    ...(input.holdRecords &&
    input.selected.remoteProcessing &&
    !isSettingsOnlyExecutionConsent(input.consent)
      ? {
          holdWhileAsked: deletedWhileAsked(
            input.registry,
            input.holdRecords,
            input.dialogue,
          ),
        }
      : {}),
  };
  return { ...options, ...bindScopedAppReadsWithResults(options) };
}
