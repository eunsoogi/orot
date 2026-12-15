import {
  visitTaskBudget,
  withCompactVisitQuestionPrompt,
} from './compactVisitQuestionPrompt';
import { bindScopedAppReads } from '../../aiFeatures/integration/scopedAppReads';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { visitBaseConsentScope } from '../execution/inferenceConsentScopes';
import { withMealRecordScope } from '../execution/conversationSettingsPermissions';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import type {
  MultiAgentWorkflowOptions,
  OutboundProcessingRequest,
  EvidenceSearchTool,
  EvidenceItem,
} from '@orot/agent-runtime';
import type { AiWorkflowObserver } from '../workflowActivity';
import { createExecutionConsentRegistry } from '../execution/consentRegistry';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../../providers/selection/types';
import { resolveProviderSelection } from '../../providers/selection/providerSelection';
import { visitRecommendationRequirements } from '../../providers/selection/options';
import { t } from '../../i18n';
import { createVisitQuestionEvidenceAliases } from './evidenceAliases';
import { createVisitQuestionEvidenceSearchTools } from './evidenceTools';
import type { VisitQuestionContextResult } from './evidenceService';
import { createVisitQuestionTaskResponder } from './taskContract';
import type { VisitQuestionTaskResult } from './taskContract';
import type { VisitQuestionEvidenceItem } from './taskContract';
import { createVisitToolEventMapper } from './workflowToolEvents';
import { createQuestionIdentity } from '../../nextVisitQuestions/questionIdentity';
import { mapVisitQuestionWorkflowResult } from './workflowResults';
import {
  providerDiagnostic,
  reportProviderException,
  reportWorkflowOutcome,
} from '../../providers/diagnostics';
import { appleVisitPeriodTool } from './appleVisitPeriodTool';
import { visitNativeToolDenialObserver } from './visitNativeToolDenialObserver';
type ReadyContext = Extract<VisitQuestionContextResult, { status: 'ready' }>;
/** Runs visit preparation through the shared handoff; consent precedes each remote payload. */
export async function runVisitQuestionWorkflow(input: {
  readonly prepared: ReadyContext;
  /** Use the actual conversation turn when supplied by the caller. */
  readonly request?: string;
  readonly generatedTools?: readonly EvidenceSearchTool[];
  readonly selection: ProviderSelection | null;
  readonly providerOptions: readonly ProviderSelectionOption[];
  readonly recipient?: string;
  readonly consent?: ExecutionConsentPort;
  readonly confirmConsent?: (
    request: OutboundProcessingRequest,
  ) => Promise<boolean>;
  readonly signal?: AbortSignal;
  readonly observer?: AiWorkflowObserver;
  readonly registerToolSource?: (
    reference: VisitQuestionEvidenceItem,
    validate: (signal: AbortSignal) => Promise<boolean>,
  ) => EvidenceItem;
  /** An earlier public search uses one slot from the same bounded operation. */
  readonly reservedPublicSearchCall?: boolean;
  /** Its Conversation period tool may send meal text under the meal row. */
  readonly includesMeals?: boolean;
}) {
  if (!input.selection)
    return { status: 'provider_selection_required' } as const;
  const selectedOption = input.providerOptions.find(
    option =>
      option.provider.id === input.selection?.providerId &&
      option.modelId === input.selection.modelId,
  );
  const resolution = resolveProviderSelection(
    input.selection,
    input.providerOptions,
    visitRecommendationRequirements,
  );
  if (!resolution.ok) {
    if (resolution.reason === 'provider-unavailable') {
      return {
        status: 'provider_unavailable',
        message:
          resolution.message ??
          t('visitQuestions.workflow.providerUnavailable'),
      } as const;
    }
    return { status: 'provider_selection_required' } as const;
  }
  if (!selectedOption)
    return { status: 'provider_selection_required' } as const;
  const remoteProcessing =
    selectedOption.privacyBoundary === 'selected-context-remote';
  const requestedRecipient = input.recipient?.trim();
  if (
    remoteProcessing &&
    (!requestedRecipient || requestedRecipient.length > 256)
  ) {
    return {
      status: 'consent_required',
      message: t('visitQuestions.workflow.consent.accountRequired'),
    } as const;
  }
  const recipient = remoteProcessing ? (requestedRecipient ?? '') : 'on-device';
  const providerWindow = resolution.provider.capabilities.contextWindowTokens;
  const budget = visitTaskBudget(selectedOption, providerWindow);
  const aliases = createVisitQuestionEvidenceAliases(
    input.prepared.evidence.batch,
  );
  const periodContent = new Map<string, string>();
  const mapToolEvent = input.registerToolSource
    ? createVisitToolEventMapper({
        aliases,
        register: input.registerToolSource,
        revalidate: references => input.prepared.revalidateEvidence(references),
      })
    : undefined;
  const selectedApple =
    selectedOption.provider.id === APPLE_PROVIDER_ID ||
    selectedOption.provider.id === APPLE_PCC_PROVIDER_ID;
  const tools = createVisitQuestionEvidenceSearchTools({
    aliases,
    searchEvidence: (query, maxEvidenceItems, sourceKind, signal, runtime) =>
      input.prepared.searchEvidence(
        query,
        maxEvidenceItems,
        sourceKind,
        signal,
        runtime,
      ),
    initialEvidenceCount: aliases.batch.items.length,
    appleNativeQueryGuidance:
      selectedApple &&
      selectedOption.provider.capabilities.toolCalling === true,
    maxEvidenceItems: budget.maxEvidenceItems,
    healthContextTool: selectedApple
      ? appleVisitPeriodTool(input.prepared.healthContextTool)
      : input.prepared.healthContextTool,
    generatedTools: input.generatedTools,
    notePeriodEvidence: item =>
      periodContent.set(item.evidenceId, item.content),
  });
  // Durable tool events need a fresh identity even after the app process restarts.
  const operationRunId = createQuestionIdentity();
  const legacyConsent = createExecutionConsentRegistry(
    input.confirmConsent ?? (async () => false),
  );
  const options: MultiAgentWorkflowOptions<VisitQuestionTaskResult> = {
    execution: {
      operationRunId,
      providerId: input.selection.providerId,
      modelId: input.selection.modelId,
      recipient: recipient!,
      remoteProcessing,
      // Meal text moves the request to the exact meal row of the visit scope.
      consentScope: withMealRecordScope(
        visitBaseConsentScope(
          input.generatedTools?.some(
            tool => tool.sourceKind === 'generated_artifact',
          ) === true,
        ),
        input.includesMeals === true,
      ),
      allowedScope: {
        sourceKinds: [
          'personal_record',
          'reviewed_memory',
          ...(input.generatedTools?.some(
            tool => tool.sourceKind === 'generated_artifact',
          )
            ? ['generated_artifact' as const]
            : []),
        ],
      },
      budget,
    },
    provider: resolution.provider,
    onModelStage: (stage, event) => providerDiagnostic('visit', stage, event),
    onNativeToolDenial: selectedApple
      ? visitNativeToolDenialObserver()
      : undefined,
    request:
      input.request ??
      '다음 외래 진료에서 확인할 질문을 현재 기록 근거와 함께 준비해 주세요.',
    context: input.prepared.appointmentContext,
    task: withCompactVisitQuestionPrompt(
      createVisitQuestionTaskResponder(),
      budget,
      providerWindow,
      item => periodContent.get(item.evidenceId) === item.content,
    ),
    initialEvidence: aliases.batch,
    tools,
    ...(input.prepared.store ? { store: input.prepared.store } : {}),
    // Production supplies the live port; legacy callback-only callers keep their snapshot registry.
    consent: input.consent ?? legacyConsent,
    async revalidateEvidence(references, signal) {
      if (signal.aborted) return false;
      const current = [];
      for (const reference of references) {
        const item = aliases.originalOf(reference);
        if (!item) return false;
        current.push(item);
      }
      return current.length
        ? input.prepared.revalidateEvidence(current)
        : input.prepared.revalidateEvidence(current, { allowEmpty: true });
    },
  };
  try {
    providerDiagnostic('visit', 'workflow', 'started');
    const result = await runMultiAgentWorkflow(
      { ...options, tools: bindScopedAppReads(options) },
      {
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.observer?.onProgress
          ? { onProgress: input.observer.onProgress }
          : {}),
        ...(input.observer?.onTaskStreamEvent
          ? { onTaskStreamEvent: input.observer.onTaskStreamEvent }
          : {}),
        ...(input.observer?.onToolEvent
          ? {
              onToolEvent: event =>
                input.observer?.onToolEvent?.(
                  mapToolEvent ? mapToolEvent(event) : event,
                ),
            }
          : {}),
      },
    );
    reportWorkflowOutcome(
      'visit',
      result.status,
      'providerErrorCode' in result ? result.providerErrorCode : undefined,
      'reason' in result ? result.reason : undefined,
    );
    return await mapVisitQuestionWorkflowResult({
      result,
      aliases,
      prepared: input.prepared,
    });
  } catch (error) {
    reportProviderException('visit', error);
    throw error;
  } finally {
    // A later recommendation must start with a new consent snapshot.
    legacyConsent.clear(operationRunId);
  }
}
