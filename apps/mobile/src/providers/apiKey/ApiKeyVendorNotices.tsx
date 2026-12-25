import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';
import { apiKeyProviderDescriptor } from './apiKeyProviderRegistry';

/** Vendor terms the registry repeats where consent is collected; empty for providers
 * outside the registry, so callers never branch on a vendor name. */
export function apiKeySelectionNotices(providerId: string): readonly string[] {
  return (apiKeyProviderDescriptor(providerId)?.selectionNotices ?? []).map(
    key => t(key),
  );
}

/** The one line of a caution where the consent folds its full text. A caution without a
 * line stays fully visible. */
export function apiKeyNoticeLine(notice: string): string | undefined {
  return notice === t('apiKeyProvider.selectionFreeTier')
    ? t('apiKeyProvider.selectionFreeTierLine')
    : undefined;
}

/** One caution box per notice. VoiceOver reads each box as a single "주의, …" element;
 * it is a standing notice, not an alert, and never blocks the confirm action. */
export function ApiKeyVendorNotices({
  notices,
  testID,
}: {
  readonly notices: readonly string[] | undefined;
  readonly testID: string;
}) {
  return (notices ?? []).map(notice => (
    <View
      accessible
      accessibilityLabel={`${t('apiKeyProvider.noticeLabel')}, ${notice}`}
      key={notice}
      style={apiKeyNoticeStyles.box}
      testID={testID}
    >
      <AppSymbol
        name="exclamationmark.triangle.fill"
        color={appColors.warning}
      />
      <Text style={apiKeyNoticeStyles.text}>{notice}</Text>
    </View>
  ));
}

/** The caution look, shared with the consent that folds the full text. */
export const apiKeyNoticeStyles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.compact,
    padding: appSpacing.cozy,
    borderRadius: appRadii.control,
    backgroundColor: appColors.warningSurface,
  },
  text: { flex: 1, color: appColors.text, fontSize: appFontSizes.subhead },
});
