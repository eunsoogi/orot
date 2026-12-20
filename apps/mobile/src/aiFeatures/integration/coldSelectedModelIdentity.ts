import { routedExternalReportOutputVersion } from '../../ragConversation/routedPossibilityVersions';
import type { MultiAgentBudget } from '@orot/agent-runtime';
import { stableJson } from './evidenceUtils';
import type { SelectedAiResolution } from './provider';

/** The cold owner pins the same model, route, and credential recipient. */
export function coldSelectedModelIdentity(
  value: Extract<SelectedAiResolution, { status: 'ready' }>,
  budget?: MultiAgentBudget,
) {
  return stableJson({
    selection: value.selection,
    provider: value.provider.id,
    model: value.modelId,
    recipient: value.recipient,
    remote: value.remoteProcessing,
    ...(budget?.contextProfile === 'analysis_8k'
      ? {
          contextWindowTokens: value.option?.contextWindowTokens ?? null,
          nativeContextAdmission: value.option?.nativeContextAdmission === true,
        }
      : {}),
  });
}

/** Rebind only the app-owned recipe; never send or repeat initial retrieval. */
export async function coldReportSelection(
  {
    dependencies: deps,
    signal,
  }: Pick<
    import('./restoreColdRagInvocation').ColdRagInput,
    'dependencies' | 'signal'
  >,
  routedAnalysis:
    | import('../../ragConversation/routedPossibilityVersions').RoutedPossibilityTaskVersion
    | undefined,
) {
  const select =
    routedAnalysis === routedExternalReportOutputVersion &&
    deps.selectedAiForReport
      ? deps.selectedAiForReport
      : deps.selectedAi;
  return { select, selected: await select(signal) };
}
