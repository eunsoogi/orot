import { selectedAppleReportContext } from './selectedAppleReportContext';
import { reportOutputLengthProvider } from '../../providers/reportOutputLengthProvider';
import {
  analysisContextWindow,
  ANALYSIS_RESPONSE_RESERVE,
  AnalysisContextBudgetError,
  fitsProviderReportInput,
  fitsRoutedAnalysisContext,
  invokeProductionRequest,
} from '@orot/agent-runtime';
import {
  externalReportOutputControls,
  supportsProviderDefaultReportOutput,
  type ExternalReportOutputControls,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';

/** Use only the exact selected provider policy; retain other adapters' controls. */
export function dailyReportOutputControls(
  selected: AnalysisSelection,
): ExternalReportOutputControls {
  if (selectedAppleReportContext(selected)) return {};
  const { provider, modelId, remoteProcessing } = selected;
  if (remoteProcessing && supportsProviderDefaultReportOutput(provider))
    return externalReportOutputControls(provider, modelId);
  return provider.capabilities.requestControls?.includes('maxOutputTokens')
    ? { maxOutputTokens: ANALYSIS_RESPONSE_RESERVE }
    : {};
}

export function dailyAnalysisRequest(
  request: LanguageModelRequest,
  controls: Pick<LanguageModelRequest, 'maxOutputTokens'>,
): LanguageModelRequest {
  return controls.maxOutputTokens === undefined
    ? request
    : { ...request, maxOutputTokens: controls.maxOutputTokens };
}

type AnalysisSelection = Extract<
  import('./provider').SelectedAiResolution,
  { status: 'ready' }
>;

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
  if (
    selectedAppleReportContext(selected) ||
    dailyNativeContextWindow(selected) !== undefined
  )
    return true;
  const reportInput =
    selected.remoteProcessing &&
    selected.provider.id === selected.selection.providerId &&
    selected.modelId === selected.selection.modelId &&
    selected.provider === selected.option.provider &&
    selected.modelId === selected.option.modelId
      ? fitsProviderReportInput(
          request,
          selected.provider,
          selected.modelId,
          selected.option.contextWindowTokens,
          true,
        )
      : undefined;
  return (
    reportInput ??
    fitsRoutedAnalysisContext(
      request,
      selected.remoteProcessing,
      selected.provider.capabilities.contextWindowTokens,
      selected.option.contextWindowTokens,
    )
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
    selectedAppleReportContext(selected)
      ? undefined
      : dailyNativeContextWindow(selected),
  );
}
