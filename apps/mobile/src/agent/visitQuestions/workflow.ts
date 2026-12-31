import {
  visitTaskBudget,
  visitQuestionPromptFor,
} from './compactVisitQuestionPrompt';
import { reportNativeContext } from '../../providers/reportNativeContext';
import {
  visitQuestionProviderUnavailable,
  visitQuestionRecipientRequired,
} from './visitQuestionProviderFailure';
import { visitBaseConsentScope } from '../execution/inferenceConsentScopes';
import { withMealRecordScope } from '../execution/conversationSettingsPermissions';
import * as directVisit from './directOverviewVisitEvidence';
import {
  bindNativeReportContext,
  type ExecutionConsentPort,
  type MultiAgentWorkflowOptions,
  type OutboundProcessingRequest,
  type EvidenceSearchTool,
  type EvidenceItem,
} from '@orot/agent-runtime';
import type { AiWorkflowObserver } from '../workflowActivity';
import { createExecutionConsentRegistry } from '../execution/consentRegistry';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../../providers/selection/types';
import { resolveProviderSelection } from '../../providers/selection/providerSelection';
import { visitRecommendationRequirements } from '../../providers/selection/options';
import { createVisitQuestionEvidenceAliases } from './evidenceAliases';
import { createVisitQuestionEvidenceSearchTools } from './evidenceTools';
import { visitToolOptions } from './visitToolOffer';
import type { VisitQuestionContextResult } from './evidenceService';
import {
  createVisitQuestionTaskResponder,
  type VisitQuestionTaskResult,
  type VisitQuestionEvidenceItem,
} from './taskContract';
import { createVisitToolEventMapper } from './workflowToolEvents';
import type { RetainedMaterial } from '../../aiFeatures/integration/retainedMaterial';
import { createQuestionIdentity } from '../../nextVisitQuestions/questionIdentity';
import { ReadRecordDeletedError } from '../../storage/conversationWaitingReads';
import { refuseDeletedReads } from '../../aiFeatures/integration/refuseDeletedReads';
import {
  mapVisitQuestionWorkflowResult,
  visitReadRecordDeleted,
} from './workflowResults';
import {
  providerDiagnostic,
  reportProviderException,
  reportWorkflowOutcome,
} from '../../providers/diagnostics';
import { overviewVisitPeriodDays } from './overviewVisitPeriodEmpty';
import { withVisitPeriodCorrection } from './visitReadCorrection';
import { taggedVisitPeriodTool } from './taggedVisitPeriodTool';
import { createOverviewVisitRecovery as visitRecovery } from './overviewVisitRecovery';
import { visitNativeToolDenialObserver } from './visitNativeToolDenialObserver';
import { withNativeHealthDayMinimum } from '../../conversationTools/healthContextToolDefinition';
export async function runVisitQuestionWorkflow(input: {
  readonly prepared: Extract<VisitQuestionContextResult, { status: 'ready' }>;
  readonly request?: string;
  readonly directOverview?: boolean;
  readonly generatedTools?: readonly EvidenceSearchTool[];
  readonly selection: ProviderSelection | null;
  readonly providerOptions: readonly ProviderSelectionOption[];
  readonly recipient?: string;
  readonly nativeReportContext?: ReturnType<typeof reportNativeContext>;
  readonly consent?: ExecutionConsentPort;
  readonly confirmConsent?: (
    request: OutboundProcessingRequest,
  ) => Promise<boolean>;
  /** Whether something behind this evidence was deleted since it was read. */
  readonly readsDeleted?: (
    items: readonly VisitQuestionEvidenceItem[],
  ) => Promise<boolean>;
  readonly signal?: AbortSignal;
  readonly observer?: AiWorkflowObserver;
  readonly registerToolSource?: (
    reference: VisitQuestionEvidenceItem,
    retained: RetainedMaterial | undefined,
  ) => EvidenceItem;
  readonly reservedPublicSearchCall?: boolean;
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
  if (!resolution.ok || !selectedOption) {
    if (!resolution.ok && resolution.reason === 'provider-unavailable')
      return visitQuestionProviderUnavailable(resolution.message);
    return { status: 'provider_selection_required' } as const;
  }
  const remoteProcessing =
    selectedOption.privacyBoundary === 'selected-context-remote';
  const requestedRecipient = input.recipient?.trim();
  if (
    remoteProcessing &&
    (!requestedRecipient || requestedRecipient.length > 256)
  )
    return visitQuestionRecipientRequired();
  const recipient = remoteProcessing ? (requestedRecipient ?? '') : 'on-device';
  const budget = visitTaskBudget(selectedOption);
  const { provider } = resolution;
  const overview = visitRecovery(input, provider);
  const { evidence } = input.prepared;
  const aliases = createVisitQuestionEvidenceAliases(evidence.batch);
  const periodContent = new Map<string, string>();
  const mapToolEvent = input.registerToolSource
    ? createVisitToolEventMapper({
        aliases,
        register: input.registerToolSource,
        retained: input.prepared.retainedSource,
      })
    : undefined;
  const guidedTools = provider.capabilities.nativeVisitToolGuidance === true;
  const intMin = provider.capabilities.nativeToolIntegerMinimum === true;
  const hasGenerated = Boolean(
    input.generatedTools?.some(
      tool => tool.sourceKind === 'generated_artifact',
    ),
  );
  const buildTools = (healthContext: EvidenceSearchTool | undefined) =>
    createVisitQuestionEvidenceSearchTools({
      aliases,
      searchEvidence: (q, l, k, s, r, ...sel) =>
        input.prepared.searchEvidence(q, l, k, s, r, ...sel),
      initialEvidenceCount: aliases.batch.items.length,
      toolCalling: provider.capabilities.toolCalling,
      maxEvidenceItems: budget.maxEvidenceItems,
      healthContextTool: withVisitPeriodCorrection(
        guidedTools
          ? taggedVisitPeriodTool(healthContext, intMin)
          : healthContext && intMin
            ? withNativeHealthDayMinimum(healthContext)
            : healthContext,
        input.directOverview === true ? overviewVisitPeriodDays : undefined,
      ),
      generatedTools: input.generatedTools,
      notePeriodEvidence: item =>
        periodContent.set(item.evidenceId, item.content),
    });
  const operationRunId = createQuestionIdentity();
  const legacyConsent = createExecutionConsentRegistry(
    input.confirmConsent ?? (async () => false),
  );
  const consent = input.consent ?? legacyConsent;
  const { readsDeleted } = input;
  const options: MultiAgentWorkflowOptions<VisitQuestionTaskResult> = {
    execution: {
      operationRunId,
      providerId: input.selection.providerId,
      modelId: input.selection.modelId,
      recipient: recipient!,
      remoteProcessing,
      consentScope: withMealRecordScope(
        visitBaseConsentScope(hasGenerated),
        input.includesMeals === true,
      ),
      allowedScope: {
        sourceKinds: [
          'personal_record',
          'reviewed_memory',
          ...(hasGenerated ? ['generated_artifact' as const] : []),
        ],
      },
      budget,
    },
    provider,
    onModelStage: (stage, event) => providerDiagnostic('visit', stage, event),
    onNativeToolDenial: visitNativeToolDenialObserver(),
    request:
      input.request ??
      '다음 외래 진료에서 확인할 질문을 현재 기록 근거와 함께 준비해 주세요.',
    context: input.prepared.appointmentContext,
    task: overview.task(
      visitQuestionPromptFor(
        createVisitQuestionTaskResponder(aliases.originalOf),
        budget,
        resolution.provider.capabilities,
        item => periodContent.get(item.evidenceId) === item.content,
        Boolean(input.generatedTools?.length),
        guidedTools ? 'local' : 'api',
      ),
    ),
    initialEvidence: aliases.batch,
    ...visitToolOptions(provider, buildTools(input.prepared.healthContextTool)),
    ...(input.prepared.store ? { store: input.prepared.store } : {}),
    consent,
    ...(readsDeleted &&
      refuseDeletedReads(consent, ({ items }) =>
        readsDeleted(items.flatMap(item => aliases.originalOf(item) ?? [])),
      )),
  };
  const nativeReport =
    input.nativeReportContext ?? reportNativeContext(selectedOption);
  if (nativeReport) bindNativeReportContext(options.execution, nativeReport);
  try {
    providerDiagnostic('visit', 'workflow', 'started');
    const run = await directVisit.runVisitWithDirectEvidence(
      options,
      directVisit.overviewVisitPrefetch(input, buildTools),
      {
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.observer?.onProgress
          ? { onProgress: input.observer.onProgress }
          : {}),
        ...(input.observer?.onTaskStreamEvent
          ? { onTaskStreamEvent: input.observer.onTaskStreamEvent }
          : {}),
        onToolEvent: overview.observe(event =>
          input.observer?.onToolEvent?.(
            mapToolEvent ? mapToolEvent(event) : event,
          ),
        ),
      },
    );
    if (run.kind === 'early') return run.early;
    const { result } = run;
    reportWorkflowOutcome(
      'visit',
      result.status,
      'providerErrorCode' in result ? result.providerErrorCode : undefined,
      'reason' in result ? result.reason : undefined,
    );
    return (
      overview.empty(result) ??
      mapVisitQuestionWorkflowResult({
        result,
        aliases,
        prepared: input.prepared,
      })
    );
  } catch (error) {
    if (error instanceof ReadRecordDeletedError)
      return visitReadRecordDeleted(evidence.memoryStatus);
    reportProviderException('visit', error);
    throw error;
  } finally {
    legacyConsent.clear(operationRunId);
  }
}
