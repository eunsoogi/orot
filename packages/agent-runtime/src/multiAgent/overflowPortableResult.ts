import { fitsTaskReportInput } from './providerReportOutput';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { nativeReportContext } from './nativeReportContext';
import { fitsSelectedAnalysisContext } from './nativeContextTokens';
import { fitsRoutedAnalysisContext, nativeAnalysisWindow } from './analysisContextBudget';
import type { TaskResponderInput } from './contracts';
import { nativeToolMessagesForRequest, withNativeTools } from './nativeTools';
import { buildTaskRequest } from './requests';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** Test the complete offered request before changing its guidance encoding.
 * The same tool offers, paired receipts, grant and final validator stay in use. */
export async function buildOverflowPortableResult<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  offered: LanguageModelRequest,
  input: TaskResponderInput,
): Promise<LanguageModelRequest | undefined> {
  const { options } = context;
  const sdkReport = nativeReportContext(options.provider, options.execution);
  const providerWindow = options.provider.capabilities.contextWindowTokens;
  if (
    !options.task.overflowPortableResultInstructions ||
    state.phase !== 'revised_response' ||
    state.budget.contextProfile !== 'analysis_8k' ||
    (!sdkReport && nativeAnalysisWindow(options.execution, providerWindow) !== undefined) ||
    offered.toolChoice === 'required' ||
    context.pendingNativeToolCallId ||
    context.signal.aborted ||
    options.operationJournal ||
    options.journalVerifiedModelDecisions ||
    state.toolCalls < 2
  )
    return;
  const fits = (request: LanguageModelRequest) =>
    fitsTaskReportInput(options, request, state.budget.contextWindowTokens) ??
    (sdkReport
      ? fitsSelectedAnalysisContext(
          options.provider,
          options.execution,
          request,
          state.budget.contextWindowTokens,
        )
      : fitsRoutedAnalysisContext(
          request,
          options.execution.remoteProcessing,
          providerWindow,
          state.budget.contextWindowTokens,
        ));
  if (await fits(offered)) return;
  const receipts = nativeToolMessagesForRequest(context.nativeToolMessages).slice(-4);
  for (const index of [0, 2]) {
    const call = receipts[index];
    const result = receipts[index + 1];
    if (
      call?.role !== 'assistant' ||
      call.toolCalls?.length !== 1 ||
      result?.role !== 'tool' ||
      result.toolCallId !== call.toolCalls[0]?.id
    )
      return;
  }
  const instructions = options.task.overflowPortableResultInstructions(input);
  if (!instructions) return;
  const compact = await buildTaskRequest(
    options.provider,
    options.task,
    input,
    state.budget,
    undefined,
    undefined,
    instructions,
  );
  if (compact.status !== 'ready') return;
  const exact = withNativeTools(context, state, compact.request);
  return (await fits(exact)) ? exact : undefined;
}
