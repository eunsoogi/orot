import { fitsProviderReportInput } from './analysisContextBudget';
import { fitsSelectedAnalysisContext } from './nativeContextTokens';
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

/** Resolve generation output before the exact refreshed offer is approved or journaled. */
export function providerReportOutput<TResult>(
  options: SelectedReport<TResult>,
  request: LanguageModelRequest,
): ExternalReportOutputRequest {
  if (!usesProviderReportOutput(options)) return { request };
  return externalReportOutputRequest(options.provider, options.execution.modelId, request);
}
