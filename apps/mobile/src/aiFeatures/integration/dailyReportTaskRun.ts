import {
  bindNativeReportContext,
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type ExecutionConsentPort,
  type WorkflowResultPublication,
  type MultiAgentWorkflowOptions,
  type PrepareOwnedNativeReadContinuation,
  type EvidenceSourceKind,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { analysisInputOwner } from './analysisInputOwner';
import { dailyReportScope } from './dailyReportConsentRequest';
import {
  dailyNativeToolDenialObserver,
  reportDailyModelDiagnostic,
} from './dailyReportFailureDiagnostics';
import { createDailyReportTask } from './dailyReportTask';
import type { prepareDailyReportTaskEvidence } from './dailyReportTaskEvidence';
import type {
  parseReportModelResponse,
  ReportModelContext,
} from './dailyReportModelAnalysis';
import type { SelectedAiResolution } from './provider';
import { dailyDocumentWorkflowProvider } from './dailyDocumentOwner';
import type { DailyReportNativeDocumentOwner } from './dailyReportTypes';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import type { DeclaredResultTool } from '../../conversationTools/declaredToolResults';
import { reportOutputLengthProvider } from '../../providers/reportOutputLengthProvider';

/** Assemble the exact existing Daily consent scope and provider for the shared
 * writer. The caller still owns source capture and the publication transaction. */
export async function runDailyReportTask(
  input: {
    selected: Extract<SelectedAiResolution, { status: 'ready' }>;
    runId: string;
    reportContext: ReportModelContext;
    includesSystemCalendar?: boolean;
    includesMeals?: boolean;
    extendedReadConsent?: boolean;
    evidence: NonNullable<ReturnType<typeof prepareDailyReportTaskEvidence>>;
    consent: ExecutionConsentPort;
    confirmAfterConsent?: MultiAgentWorkflowOptions['confirmAfterConsent'];
    tools: readonly EvidenceSearchTool[];
    toolOrder?: readonly string[];
    declaredResultTools?: readonly DeclaredResultTool[];
    prepareContinuation?: PrepareOwnedNativeReadContinuation;
    signal: AbortSignal;
    current(): boolean;
    onDispatch?(): void;
    onConsent?(): void;
    nativeDocument?: DailyReportNativeDocumentOwner;
  } & WorkflowResultPublication<
    NonNullable<ReturnType<typeof parseReportModelResponse>>
  >,
) {
  const { selected, signal } = input;
  const owner = analysisInputOwner(selected);
  const current = () =>
    !signal.aborted &&
    owner.current() &&
    input.current() &&
    selected.onDeviceSelectionWitness?.isCurrent() !== false;
  if (!current() || !(await owner.confirm()) || !current()) return;
  const execution = {
    operationRunId: input.runId,
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: selected.recipient,
    remoteProcessing: selected.remoteProcessing,
    allowedScope: {
      sourceKinds: [
        ...new Set<EvidenceSourceKind>([
          'personal_record',
          ...input.tools.map(tool => tool.sourceKind),
        ]),
      ],
    },
    consentScope: dailyReportScope(input),
    budget: analysisWorkflowBudget(selected.option),
  };
  const native = selectedAppleReportContext(selected);
  if (native) bindNativeReportContext(execution, native);
  const nativeProvider =
    input.nativeDocument && native
      ? dailyDocumentWorkflowProvider(input.nativeDocument)
      : undefined;
  if (input.nativeDocument && (!nativeProvider || !current())) return;
  const provider =
    nativeProvider ??
    reportOutputLengthProvider(
      selected.provider,
      selected.remoteProcessing,
      'owned-daily',
    );
  return runMultiAgentWorkflow(
    {
      request: 'Generate the Daily report.',
      task: createDailyReportTask({
        reportContext: input.reportContext,
        facts: task => input.evidence.factsForTask(task),
        ownsAutomaticNativeCallback: Boolean(
          nativeProvider || input.prepareContinuation,
        ),
      }),
      provider,
      consent: input.consent,
      confirmAfterConsent: input.confirmAfterConsent,
      tools: input.tools,
      toolOrder: input.toolOrder,
      declaredResultTools: input.declaredResultTools,
      prepareOwnedNativeReadContinuation: input.prepareContinuation,
      initialEvidence: input.evidence.initialEvidence,
      requireLiveNativeLocalReadConsent: true,
      onNativeToolDenial: dailyNativeToolDenialObserver(),
      onModelStage(stage, event) {
        if (stage === 'consent_wait' && event === 'started')
          input.onConsent?.();
        if (stage === 'provider_wait') {
          reportDailyModelDiagnostic(stage, event);
          if (event === 'started') input.onDispatch?.();
        }
      },
      execution,
    },
    { signal },
    { publishValidatedResult: input.publishValidatedResult },
  );
}
