import { apiKeyRecipientDisplayName } from '../apiKey/apiKeyProviderRegistry';
import { canDiscloseSelectedFile } from '../../agent/execution/selectedFileConsentScope';
import { SettingsSelectedFileConsentChoice } from '../../agent/execution/SettingsSelectedFileConsentChoice';
import type { ReactNode } from 'react';
import { ModelSettingsConsentDisclosure } from '../../agent/execution/ModelSettingsConsentDisclosure';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { t } from '../../i18n';
import { APPLE_PCC_PROVIDER_ID } from './privateCloudCompute';
import { AppText as Text } from '../../layout/AppText';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppButton as Button } from '../../layout/AppButton';
import { appColors } from '../../layout/appColors';
import { AppSymbol } from '../../layout/AppSymbol';
import { providerSelectionText } from './text';
import type { ProviderSelectionOption } from './types';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';
import {
  ApiKeyVendorNotices,
  apiKeySelectionNotices,
} from '../apiKey/ApiKeyVendorNotices';

/** A concrete recipient and active choice are required, so callers can omit
 * the entire confirmation stack when no child actually needs this row. */
export function selectedFileConsentControl(
  option: ProviderSelectionOption | null | undefined,
  selectedFile:
    | {
        readonly enabled: boolean;
        readonly setEnabled: (checked: boolean) => void;
      }
    | undefined,
  disabled: boolean,
) {
  const recipient =
    option && selectedFile && canDiscloseSelectedFile(option)
      ? settingsConsentRecipient(option.provider.id)
      : undefined;
  return selectedFile && recipient ? (
    <SettingsSelectedFileConsentChoice
      recipient={recipient}
      value={selectedFile.enabled}
      onChange={selectedFile.setEnabled}
      disabled={disabled}
    />
  ) : null;
}

interface ProviderSelectionConfirmationProps {
  readonly option: ProviderSelectionOption;
  readonly blockedMessage: string | null;
  readonly canConfirm: boolean;
  readonly saving: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly allowInlineCancel?: boolean;
  readonly hasActionDock?: boolean;
  readonly consentChoices?: ReactNode;
  readonly consentSlot?: 'conversation' | 'calendar';
  readonly inlineConsent?: boolean;
  readonly hideHelperCopy?: boolean;
  readonly summaryAbove?: boolean;
  readonly retainLocalPrivacy?: boolean;
}

export default function ProviderSelectionConfirmation({
  option,
  blockedMessage,
  canConfirm,
  saving,
  onConfirm,
  onCancel,
  hasActionDock = false,
  allowInlineCancel = true,
  consentSlot = 'conversation',
  inlineConsent = true,
  hideHelperCopy = false,
  summaryAbove = false,
  retainLocalPrivacy = false,
  consentChoices,
}: ProviderSelectionConfirmationProps) {
  if (
    hideHelperCopy &&
    summaryAbove &&
    hasActionDock &&
    !blockedMessage &&
    !consentChoices
  )
    return null;
  const local = option.privacyBoundary === 'on-device';
  const summary = (
    <Text style={styles.summaryText}>
      {t('modelSettings.selectedAiPrefix')}{' '}
      <Text style={styles.name}>{option.displayName}</Text>
    </Text>
  );
  return (
    <View style={styles.container} testID="provider-selection-confirmation">
      {blockedMessage ? (
        <Text accessibilityRole="alert" style={styles.blockedMessage}>
          {blockedMessage}
        </Text>
      ) : null}
      {!hideHelperCopy &&
      (local ? !summaryAbove || retainLocalPrivacy : inlineConsent) ? (
        <View style={styles.privacy}>
          <AppSymbol name="checkmark.shield.fill" />
          <Text
            style={styles.privacyCopy}
            testID="provider-selection-confirmation-privacy"
          >
            {local
              ? providerSelectionText.onDevicePrivacy
              : option.provider.id === APPLE_PCC_PROVIDER_ID
                ? t('provider.pcc.privacy')
                : option.recipient
                  ? t('apiKeyProvider.selectionPrivacy', {
                      recipient: apiKeyRecipientDisplayName(option.recipient),
                    })
                  : providerSelectionText.remotePrivacy}
          </Text>
        </View>
      ) : null}
      {!hideHelperCopy && inlineConsent && !local ? (
        <ApiKeyVendorNotices
          notices={apiKeySelectionNotices(option.provider.id)}
          testID="provider-selection-vendor-notice"
        />
      ) : null}
      {!hideHelperCopy &&
      inlineConsent &&
      !local &&
      settingsConsentRecipient(option.provider.id) ? (
        <ModelSettingsConsentDisclosure
          slot={consentSlot}
          recipient={settingsConsentRecipient(option.provider.id)!}
        />
      ) : null}
      {consentChoices}
      {!hideHelperCopy && option.billingEntity ? (
        <Text style={styles.usageCost} testID="provider-selection-usage-cost">
          {t('apiKeyProvider.usageCost', {
            billingEntity: option.billingEntity,
          })}
        </Text>
      ) : !hideHelperCopy && option.provider.id === 'openai-api-decisions' ? (
        <Text style={styles.usageCost}>{t('modelSettings.apiUsageCost')}</Text>
      ) : null}
      {summaryAbove ? (
        !hasActionDock && allowInlineCancel ? (
          <Button
            disabled={saving}
            onPress={onCancel}
            testID="provider-selection-cancel"
            title={providerSelectionText.cancel}
            variant="neutral"
          />
        ) : null
      ) : hasActionDock || !allowInlineCancel ? (
        <View style={styles.summary}>{summary}</View>
      ) : (
        <Pressable
          style={styles.summary}
          accessibilityRole="button"
          accessibilityLabel={`${option.displayName}, ${providerSelectionText.cancel}`}
          disabled={saving}
          onPress={onCancel}
          testID="provider-selection-cancel"
        >
          {summary}
        </Pressable>
      )}
      {!hasActionDock ? (
        <Button
          disabled={saving || !canConfirm}
          onPress={onConfirm}
          testID="provider-selection-confirm"
          title={t('modelSettings.confirmLanguage')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: appSpacing.compact },
  privacy: {
    flexDirection: 'row',
    gap: appSpacing.compact,
    alignItems: 'center',
    paddingBottom: appSpacing.sm,
  },
  privacyCopy: {
    flex: 1,
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
  },
  usageCost: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  // Fill groups identity; privacy copy and explicit confirmation remain outside this decoration.
  summary: {
    padding: appSpacing.lg,
    borderRadius: appRadii.card,
    borderWidth: 0,
    backgroundColor: appColors.surface,
  },
  summaryText: {
    fontSize: appFontSizes.body,
    fontWeight: '600',
    color: appColors.text,
  },
  name: { color: appColors.primaryText },
  blockedMessage: { color: appColors.danger },
});
