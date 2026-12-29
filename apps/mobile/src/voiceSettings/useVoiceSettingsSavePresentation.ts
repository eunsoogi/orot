import type { ComponentProps } from 'react';
import { t } from '../i18n';
import { useFeatureModelCommit } from '../providers/selection/FeatureModelCommitSurface';
import type { FeatureSectionState } from '../providers/selection/FeatureSectionState';
import { useVoiceSaveConsent, type VoiceSave } from './useVoiceSaveConsent';
import { useVoiceSettingsRouteSave } from './useVoiceSettingsRouteSave';
import type { useVoiceSelection } from './useVoiceSelection';
import type { useOpenAiVoicePairSave } from './useOpenAiVoicePairSave';
import type { LiveVoicePreferencesPanel } from './LiveVoicePreferencesPanel';

export interface VoiceSettingsPanelProps {
  readonly onOpenAccounts?: () => void;
  readonly active?: boolean;
  readonly onFeatureBusy?: (pending: boolean, saving: boolean) => void;
  readonly featureSection?: FeatureSectionState;
  readonly livePreferences?: ComponentProps<typeof LiveVoicePreferencesPanel>;
}

/** Choose one commit presentation without changing draft, consent or writer ownership. */
export function useVoiceSettingsSavePresentation({
  active,
  featureSection,
  saveDisabled,
  failedLoad,
  blockedField,
  apiDraft,
  saving,
  selection,
  pairedSave,
  preferenceSave,
}: {
  active: boolean;
  featureSection?: FeatureSectionState;
  saveDisabled: boolean;
  failedLoad: boolean;
  blockedField?: 'speech' | 'tool';
  apiDraft: boolean;
  saving: boolean;
  selection: Pick<ReturnType<typeof useVoiceSelection>, 'save'>;
  pairedSave: Pick<
    ReturnType<typeof useOpenAiVoicePairSave>,
    'save' | 'busy' | 'disclosureSheet'
  >;
  preferenceSave?: VoiceSave;
}) {
  const saveLabel = t('modelSettings.confirmVoice');
  const consent = useVoiceSaveConsent(active);
  const requestSave = (): void => {
    if (saveDisabled) return;
    if (preferenceSave) consent.save(true, preferenceSave);
    else if (apiDraft) pairedSave.save();
    else consent.save(false, settle => selection.save(settle));
  };
  const featureCommit = useFeatureModelCommit(
    featureSection && active
      ? {
          label: saveLabel,
          id: 'confirm-voice-model',
          testID: 'voice-settings-save',
          blocked: saveDisabled,
          busy: saving,
          reason: failedLoad
            ? null
            : blockedField
              ? t(
                  blockedField === 'speech'
                    ? 'modelSettings.voiceChooseSpeechToSave'
                    : 'modelSettings.voiceChooseToolToSave',
                )
              : null,
          onSave: requestSave,
        }
      : undefined,
  );
  const hasDock = useVoiceSettingsRouteSave({
    active: active && !featureCommit,
    label: saveLabel,
    disabled: saveDisabled,
    busy: saving,
    onPress: requestSave,
  });
  return {
    saveLabel,
    requestSave,
    inline: !featureCommit && !hasDock,
    disclosureSheet: pairedSave.disclosureSheet ?? consent.disclosureSheet,
    consentError: consent.error,
  };
}
