import { liveVoiceModelId } from '../agent/execution/liveVoiceSettingsIdentity';
import { productionSettingsConsentReadServices } from '../agent/execution/SettingsConsentReadServices';
import type { ConsentPart } from '../agent/execution/unifiedConsent';
import { loadLiveResponsesSettings } from './liveResponsesSettings';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import {
  restorableLiveResponsesSettings,
  restoredToolModel,
} from './liveResponsesSettingsState';
import { liveVoiceConsentPresentation } from './liveVoiceConsentPresentation';
import { readOpenAiLivePairWitness } from './openAiLiveCatalog';
import {
  liveResponsesDisclosure,
  reviewLiveResponsesAggregate,
} from './reviewLiveResponsesAggregate';
import { saveReviewedOpenAiVoicePair } from './saveReviewedOpenAiVoicePair';
import { voiceSettingsStore } from './voiceSettingsStore';

/** The saved tool model, and whether both consents of the pair still count. */
async function savedPair(signal: AbortSignal) {
  const settings = await loadLiveResponsesSettings(
    undefined,
    'settings-presentation',
  );
  if (!restorableLiveResponsesSettings(settings)) return null;
  const audio =
    settings.kind === 'active'
      ? await liveVoiceConsentPresentation(
          productionSettingsConsentReadServices,
          settings.credentialEpoch,
          signal,
          settings.current,
        )
      : undefined;
  return {
    backendModel: restoredToolModel(settings),
    covered: audio?.kind === 'authorized' && audio.current(),
  };
}

/** Whether this exact pair is saved with both of its consents. */
export async function voicePairCovered(
  backend: LiveResponsesBackend,
  signal: AbortSignal,
) {
  const saved = await savedPair(signal).catch(() => null);
  return saved?.covered === true && saved.backendModel === backend;
}

/** The consent of the saved voice and tool model. `null` for a voice on the device, and
 * for a pair that cannot be saved now, for example because its model list is too old. */
export async function voicePairConsentPart(
  signal: AbortSignal,
): Promise<ConsentPart | null> {
  const { mode, model, pairAwaitingActivation } =
    await voiceSettingsStore.load();
  if (
    mode !== 'openai-api' ||
    model !== liveVoiceModelId ||
    pairAwaitingActivation
  )
    return null;
  const saved = await savedPair(signal);
  const account = await voiceSettingsStore.accountStatus();
  if (!saved || !account.connected) return null;
  const { backendModel, covered } = saved;
  if (
    !(await readOpenAiLivePairWitness(
      account.revision,
      liveVoiceModelId,
      backendModel,
      'adoption',
    ))
  )
    return null;
  const pair = {
    speechModel: liveVoiceModelId,
    backendModel,
    accountRevision: account.revision,
  } as const;
  return {
    section: 'voice',
    summary: liveResponsesDisclosure(backendModel, true),
    missing: !covered,
    async grant(current) {
      const reviewedAggregate = await reviewLiveResponsesAggregate({
        backend: backendModel,
        commonTools: true,
        signal,
        current,
        // The sheet that named this pair was agreed to.
        confirm: async () => true,
      });
      if (!reviewedAggregate) throw new Error('Voice consent expired');
      const published = await saveReviewedOpenAiVoicePair({
        pair,
        reviewedAggregate,
        signal,
        current,
      });
      if (!published()) throw new Error('Voice consent was not saved');
    },
  };
}
