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

/** The one line of a caution on the consent page, whose full text is in the full view.
 * A caution without a line stays fully visible. */
export function apiKeyNoticeLine(notice: string): string | undefined {
  return notice === t('apiKeyProvider.selectionFreeTier')
    ? t('apiKeyProvider.selectionFreeTierLine')
    : undefined;
}

/** Share the caution surface and padding so several notices fit without reducing text.
 * VoiceOver reads each row as a separate "주의, …" element, not an alert. */
export function ApiKeyVendorNotices({
  notices,
  testID,
}: {
  readonly notices: readonly string[] | undefined;
  readonly testID: string;
}) {
  if (!notices?.length) return null;
  return (
    <View style={styles.box}>
      {notices.map(notice => (
        <View
          accessible
          accessibilityLabel={`${t('apiKeyProvider.noticeLabel')}, ${notice}`}
          key={notice}
          style={styles.row}
          testID={testID}
        >
          <AppSymbol
            name="exclamationmark.triangle.fill"
            color={appColors.warning}
          />
          <Text style={styles.text}>{notice}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: appSpacing.compact,
    padding: appSpacing.cozy,
    borderRadius: appRadii.control,
    backgroundColor: appColors.warningSurface,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.compact,
  },
  text: { flex: 1, color: appColors.text, fontSize: appFontSizes.subhead },
});
