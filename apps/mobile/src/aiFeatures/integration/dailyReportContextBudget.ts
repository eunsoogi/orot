import { reportOutputLengthProvider } from '../../providers/reportOutputLengthProvider';
import {
  analysisContextWindow,
  ANALYSIS_RESPONSE_RESERVE,
  AnalysisContextBudgetError,
  fitsRoutedAnalysisContext,
  invokeProductionRequest,
} from '@orot/agent-runtime';
import {
  supportsProviderDefaultReportOutput,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';

/** Apply the existing ceiling unless the selected remote writer uses its own default. */
export function dailyAnalysisRequest(
  request: LanguageModelRequest,
  provider: LanguageModelProvider,
  remoteWriter = false,
): LanguageModelRequest {
  if (remoteWriter && supportsProviderDefaultReportOutput(provider))
    return request;
  return provider.capabilities.requestControls?.includes('maxOutputTokens')
    ? { ...request, maxOutputTokens: ANALYSIS_RESPONSE_RESERVE }
    : request;
}

type AnalysisSelection = {
  readonly provider: LanguageModelProvider;
  readonly option: {
    readonly contextWindowTokens?: number;
    readonly nativeContextAdmission?: true;
  };
  readonly remoteProcessing: boolean;
};

/** Only a verified local selection may defer admission to the in-process SDK. */
export function dailyNativeContextWindow(selected: AnalysisSelection) {
  const { nativeContextAdmission, contextWindowTokens } = selected.option;
  return !selected.remoteProcessing &&
    nativeContextAdmission === true &&
    contextWindowTokens !== undefined
    ? analysisContextWindow(
        selected.provider.capabilities.contextWindowTokens,
        contextWindowTokens,
      )
    : undefined;
}

/** Apply the same selected capability to initial and continuation offers. */
export function fitsDailyAnalysisContext(
  request: LanguageModelRequest,
  selected: AnalysisSelection,
): boolean {
  if (dailyNativeContextWindow(selected) !== undefined) return true;
  return fitsRoutedAnalysisContext(
    request,
    selected.remoteProcessing,
    selected.provider.capabilities.contextWindowTokens,
    selected.option.contextWindowTokens,
  );
}

export function assertDailyAnalysisContext(
  request: LanguageModelRequest,
  selected: AnalysisSelection,
) {
  if (!fitsDailyAnalysisContext(request, selected))
    throw new AnalysisContextBudgetError();
}

/** Only a later app budget refusal changes the stage token, not the outcome. */
export class DailyReadContinuationBudgetError extends AnalysisContextBudgetError {}

export function dailyReportBudgetBoundary(error: unknown) {
  if (error instanceof DailyReadContinuationBudgetError) return 'continuation';
  if (error instanceof AnalysisContextBudgetError) return 'admission';
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'context_limit'
  )
    return 'provider_context';
  return undefined;
}

/** Carry private execution metadata without changing the model request consent snapshot. */
export function invokeDailyAnalysis(
  provider: LanguageModelProvider,
  request: LanguageModelRequest,
  signal: AbortSignal,
  selected: AnalysisSelection,
) {
  return invokeProductionRequest(
    reportOutputLengthProvider(provider, selected.remoteProcessing === true),
    request,
    signal,
    Boolean(provider.capabilities.streaming && provider.stream),
    undefined,
    undefined,
    undefined,
    dailyNativeContextWindow(selected),
  );
}
