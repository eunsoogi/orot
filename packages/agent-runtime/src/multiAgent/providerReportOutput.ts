import { fitsProviderReportInput, fitsRoutedAnalysisContext } from './analysisContextBudget';
import { fitsSelectedAnalysisContext, nativeAnalysisFit } from './nativeContextTokens';
import { nativeReportContext } from './nativeReportContext';
import {
  externalReportOutputRequest,
  supportsProviderDefaultReportOutput,
  type ExternalReportOutputRequest,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { MultiAgentWorkflowOptions } from './contracts';

type SelectedReport<TResult> = Pick<MultiAgentWorkflowOptions<TResult>, 'execution' | 'provider'> &
  Partial<Pick<MultiAgentWorkflowOptions<TResult>, 'task'>>;

/** Ordinary calls can omit a report task. Only an explicit app opt-in on the
 * same selected adapter/model can change generation or context accounting. */
export function usesProviderReportOutput<TResult>({
  task,
  execution,
  provider,
}: SelectedReport<TResult>): boolean {
  return (
    task?.providerDefaultReportOutput === true &&
    execution.remoteProcessing &&
    provider.id === execution.providerId &&
    supportsProviderDefaultReportOutput(provider)
  );
}

/** Use the same input accounting before choosing a more compact report offer. */
export function fitsTaskReportInput<TResult>(
  options: SelectedReport<TResult>,
  request: LanguageModelRequest,
  selectedWindow?: number,
) {
  if (!usesProviderReportOutput(options)) return;
  return fitsProviderReportInput(
    request,
    options.provider,
    options.execution.modelId,
    selectedWindow,
  );
}

/** Complete estimation for a graph stage, without changing the selected adapter. */
export async function fitsSelectedTaskAnalysisContext<TResult>(
  options: SelectedReport<TResult>,
  request: LanguageModelRequest,
  selectedWindow?: number,
): Promise<boolean> {
  return (
    fitsTaskReportInput(options, request, selectedWindow) ??
    fitsSelectedAnalysisContext(options.provider, options.execution, request, selectedWindow)
  );
}

/** Whether a request fits capacity that the selected model measured or declared.
 * Without either, only the provider can decide, so nothing is held back here. */
export async function fitsKnownTaskCapacity<TResult>(
  options: SelectedReport<TResult>,
  request: LanguageModelRequest,
  selectedWindow?: number,
): Promise<boolean> {
  const { provider, execution } = options;
  const known =
    fitsTaskReportInput(options, request, selectedWindow) ??
    (await nativeAnalysisFit(provider, execution, request));
  if (known !== undefined) return known;
  return (
    !!nativeReportContext(provider, execution) ||
    fitsRoutedAnalysisContext(
      request,
      execution.remoteProcessing,
      provider.capabilities.contextWindowTokens,
      selectedWindow,
    )
  );
}

/** Resolve generation output before the exact refreshed offer is approved or journaled. */
export function providerReportOutput<TResult>(
  options: SelectedReport<TResult>,
  request: LanguageModelRequest,
): ExternalReportOutputRequest {
  if (!usesProviderReportOutput(options)) return { request };
  return externalReportOutputRequest(options.provider, options.execution.modelId, request);
}
