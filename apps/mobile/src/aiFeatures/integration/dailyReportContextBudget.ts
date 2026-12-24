import { analysisContextWindow } from '@orot/agent-runtime';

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
