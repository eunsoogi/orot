import {
  bindNativeReportContext,
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type ExecutionConsentPort,
  type WorkflowResultPublication,
  type PrepareOwnedNativeReadContinuation,
  type EvidenceSourceKind,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { analysisInputOwner } from './analysisInputOwner';
import { dailyReportScope } from './dailyReportConsentRequest';
import { postProviderProof } from './dailyReportDataDiagnostics';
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
    tools: readonly EvidenceSearchTool[];
    toolOrder?: readonly string[];
    declaredResultTools?: readonly DeclaredResultTool[];
    prepareContinuation?: PrepareOwnedNativeReadContinuation;
    signal: AbortSignal;
    current(): boolean;
    onDispatch?(): void;
    onConsent?(): void;
    revalidateAdditional?(signal: AbortSignal): Promise<boolean>;
    nativeDocument?: {
      owner: DailyReportNativeDocumentOwner;
      reprove(signal: AbortSignal): Promise<boolean>;
    };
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
      ? dailyDocumentWorkflowProvider(
          input.nativeDocument.owner,
          input.nativeDocument.reprove,
        )
      : undefined;
  if (input.nativeDocument && (!nativeProvider || !current())) return;
  const provider =
    nativeProvider ??
    reportOutputLengthProvider(
      selected.provider,
      selected.remoteProcessing,
      'owned-daily',
    );
  const result = await runMultiAgentWorkflow(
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
      revalidateEvidence: async (references, readSignal, boundary) => {
        const prove = async (proofSignal: AbortSignal) =>
          current() &&
          (await input.evidence.revalidateEvidence(references, proofSignal)) &&
          (await (input.revalidateAdditional?.(proofSignal) ?? true)) &&
          current();
        return boundary === 'publication'
          ? postProviderProof(readSignal, prove)
          : prove(readSignal);
      },
    },
    { signal },
    {
      prepareValidatedPublication: input.prepareValidatedPublication,
      publishValidatedResult: input.publishValidatedResult
        ? async (validatedResult, authority) => {
            const publish = input.publishValidatedResult!;
            const isCurrent = () => authority.isCurrent() && current();
            if (!isCurrent()) return 'stale_evidence';
            return publish(validatedResult, {
              signal: authority.signal,
              isCurrent,
              subscribe(listener) {
                const release = authority.subscribe(listener);
                const releaseSelection =
                  selected.onDeviceSelectionWitness?.subscribe(listener);
                return () => {
                  release();
                  releaseSelection?.();
                };
              },
            });
          }
        : undefined,
    },
  );
  // The shared grant does not replace the app's selected on-device owner.
  return result.status === 'result' && !current() ? undefined : result;
}
