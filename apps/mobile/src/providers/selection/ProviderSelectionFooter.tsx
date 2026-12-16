import {
  SettingsConsentSwitch,
  SettingsSearchConsentChoices,
} from '../../agent/execution/SettingsSearchConsentChoices';
import type { SettingsSearchChoices } from '../../agent/execution/settingsSearchGrants';
import { t } from '../../i18n';
import { ModelSelectionSummary } from '../../layout/ModelSelectionSummary';
import { View } from 'react-native';
import { AppButton as Button } from '../../layout/AppButton';
import { AppText as Text } from '../../layout/AppText';
import ProviderSelectionConfirmation, {
  selectedFileConsentControl,
} from './ProviderSelectionConfirmation';
import {
  providerSelectionScreenStyles as styles,
  resolutionMessage,
} from './providerSelectionScreenPresentation';
import { providerSelectionText } from './text';
import type {
  ProviderSelectionOption,
  ProviderSelectionResolution,
} from './types';
import { useFeatureModelCommit } from './FeatureModelCommitSurface';
import { useNavigationRouteActions } from '../../navigation/useNavigationRouteActions';

/** Keeps selection, disclosure and final actions in the parent page's continuous scroll flow. */
export function ProviderSelectionFooter({
  option,
  resolution,
  saving,
  message,
  saveError,
  remoteAvailable,
  onConfirm,
  onCancel,
  searchChoices,
  mealChoice,
  searchReviewStatus = 'ready',
  inlineConsent = true,
  showSummary = true,
  registerActions = true,
  featureLayout = false,
  onSearchChoices,
  selectedFile,
}: {
  readonly option: ProviderSelectionOption | null | undefined;
  readonly resolution: ProviderSelectionResolution | null;
  readonly saving: boolean;
  readonly message: string;
  readonly saveError: boolean;
  readonly remoteAvailable: boolean;
  readonly searchChoices?: SettingsSearchChoices;
  readonly mealChoice?: { value: boolean; onChange(checked: boolean): void };
  readonly searchReviewStatus?: 'ready' | 'loading' | 'unreadable';
  readonly inlineConsent?: boolean;
  readonly showSummary?: boolean;
  readonly registerActions?: boolean;
  readonly featureLayout?: boolean;
  readonly onSearchChoices?: (value: SettingsSearchChoices) => void;
  readonly selectedFile?: {
    readonly enabled: boolean;
    readonly setEnabled: (checked: boolean) => void;
  };
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const canConfirm = resolution?.ok === true && searchReviewStatus === 'ready';
  const reason =
    searchReviewStatus === 'ready'
      ? (resolutionMessage(resolution) ??
        (canConfirm ? null : providerSelectionText.unavailableProvider))
      : t(
          searchReviewStatus === 'unreadable'
            ? 'modelSettings.searchConsentUnavailable'
            : 'modelSettings.searchConsentLoading',
        );
  const featureCommit = useFeatureModelCommit(
    featureLayout && registerActions && option
      ? {
          label: t('modelSettings.confirmLanguage'),
          id: 'confirm-provider',
          testID: 'provider-selection-confirm',
          blocked: !canConfirm,
          busy: saving,
          reason,
          onSave: onConfirm,
        }
      : undefined,
  );
  const hasDock = useNavigationRouteActions(
    [
      {
        id: 'confirm-provider',
        label: t('modelSettings.confirmLanguage'),
        accessibilityLabel: t('modelSettings.confirmLanguage'),
        testID: 'provider-selection-confirm',
        systemImageName: 'checkmark',
        disabled:
          saving ||
          !option ||
          resolution?.ok !== true ||
          searchReviewStatus !== 'ready',
        busy: saving,
        onPress: onConfirm,
      },
      ...(option && !featureLayout
        ? [
            {
              id: 'cancel-provider-selection',
              label: providerSelectionText.cancel,
              accessibilityLabel: providerSelectionText.cancel,
              testID: 'provider-selection-cancel',
              systemImageName: 'xmark',
              disabled: saving,
              onPress: onCancel,
            },
          ]
        : []),
    ],
    registerActions && !featureCommit,
  );
  const inlineIdleAction = !hasDock && !featureLayout;
  const remotePrivacy = !featureLayout && inlineConsent && remoteAvailable;
  const hasActionDock =
    featureCommit || hasDock || (featureLayout && !registerActions);
  const searchNotice =
    option && !featureCommit && searchReviewStatus !== 'ready';
  const blockedMessage = featureCommit ? null : resolutionMessage(resolution);
  const searchControl =
    option &&
    mealChoice &&
    option.privacyBoundary === 'selected-context-remote' ? (
      <SettingsConsentSwitch
        name="mealRecords"
        copy={t('modelSettings.consentMealRecords')}
        value={mealChoice.value}
        onChange={mealChoice.onChange}
        disabled={saving || searchReviewStatus !== 'ready'}
      />
    ) : option && searchChoices && onSearchChoices ? (
      <SettingsSearchConsentChoices
        value={searchChoices}
        onChange={onSearchChoices}
        disabled={saving || searchReviewStatus !== 'ready'}
      />
    ) : null;
  const fileControl = selectedFileConsentControl(option, selectedFile, saving);
  const consentChoices =
    searchControl || fileControl ? (
      <>
        {searchControl}
        {fileControl}
      </>
    ) : null;
  const showConfirmation =
    option &&
    (!featureLayout || !hasActionDock || blockedMessage || consentChoices);
  if (
    !showConfirmation &&
    !searchNotice &&
    !saveError &&
    !remotePrivacy &&
    !showSummary &&
    !inlineIdleAction
  )
    return null;
  return (
    <View style={styles.footer} testID="provider-selection-footer">
      {saveError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {providerSelectionText.storageSaveError}
        </Text>
      ) : null}
      {searchNotice ? (
        <Text
          accessibilityRole={
            searchReviewStatus === 'unreadable' ? 'alert' : 'progressbar'
          }
        >
          {t(
            searchReviewStatus === 'unreadable'
              ? 'modelSettings.searchConsentUnavailable'
              : 'modelSettings.searchConsentLoading',
          )}
        </Text>
      ) : null}
      {showConfirmation && option ? (
        <ProviderSelectionConfirmation
          option={option}
          inlineConsent={inlineConsent}
          summaryAbove={!showSummary}
          hideHelperCopy={featureLayout}
          consentChoices={consentChoices}
          blockedMessage={blockedMessage}
          canConfirm={resolution?.ok === true && searchReviewStatus === 'ready'}
          saving={saving}
          hasActionDock={hasActionDock}
          onConfirm={onConfirm}
          allowInlineCancel={!featureLayout}
          onCancel={onCancel}
        />
      ) : (
        <>
          {remotePrivacy ? (
            <Text>{providerSelectionText.remotePrivacy}</Text>
          ) : null}
          {showSummary ? (
            <ProviderSelectionCurrentSummary message={message} />
          ) : null}
          {inlineIdleAction ? (
            <Button disabled title={t('modelSettings.confirmLanguage')} />
          ) : null}
        </>
      )}
    </View>
  );
}

/** Present the same saved identity above or below the choices, without moving actions. */
export function ProviderSelectionCurrentSummary({
  message,
  draft,
}: {
  readonly message: string;
  readonly draft?: string;
}) {
  const prefix = providerSelectionText.selectedPrefix;
  const selected = message.startsWith(prefix);
  return (
    <ModelSelectionSummary
      label={
        draft
          ? t('modelSettings.selectedAiPrefix')
          : selected
            ? prefix
            : undefined
      }
      value={
        draft ?? (selected ? message.slice(prefix.length).trimStart() : message)
      }
      testID="provider-selection-current"
    />
  );
}
