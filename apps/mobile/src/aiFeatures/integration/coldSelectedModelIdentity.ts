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
