import type { ComponentProps } from 'react';
import { t } from '../i18n';
import { useFeatureModelCommit } from '../providers/selection/FeatureModelCommitSurface';
import type { FeatureSectionState } from '../providers/selection/FeatureSectionState';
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
  busy,
  failedLoad,
  apiDraft,
  pairReady,
  saving,
  selection,
  pairedSave,
  cancelDraft,
}: {
  active: boolean;
  featureSection?: FeatureSectionState;
  saveDisabled: boolean;
  busy: boolean;
  failedLoad: boolean;
  apiDraft: boolean;
  pairReady: boolean;
  saving: boolean;
  selection: Pick<ReturnType<typeof useVoiceSelection>, 'save'>;
  pairedSave: Pick<ReturnType<typeof useOpenAiVoicePairSave>, 'save' | 'busy'>;
  cancelDraft: () => void;
}) {
  const saveLabel = t('modelSettings.confirmVoice');
  const requestSave = (): void => {
    if (saveDisabled) return;
    if (apiDraft) pairedSave.save();
    else selection.save();
  };
  const featureCommit = useFeatureModelCommit(
    featureSection && active
      ? {
          label: saveLabel,
          id: 'confirm-voice-model',
          cancelID: 'cancel-voice-model',
          testID: 'voice-settings-save',
          blocked: saveDisabled,
          busy: saving,
          reason: failedLoad
            ? t('modelSettings.voiceReadFailed')
            : apiDraft && !pairReady && !busy
              ? t('modelSettings.liveVoicePairRecovery')
              : null,
          onSave: requestSave,
          onCancel: cancelDraft,
        }
      : undefined,
  );
  const hasDock = useVoiceSettingsRouteSave({
    active: active && !featureCommit,
    label: saveLabel,
    disabled: saveDisabled,
    busy: busy || pairedSave.busy,
    onPress: requestSave,
  });
  return { saveLabel, requestSave, inline: !featureCommit && !hasDock };
}
