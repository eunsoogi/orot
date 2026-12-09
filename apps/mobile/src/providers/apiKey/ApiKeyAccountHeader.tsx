import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { TitleBadgeLine } from '../../layout/TitleBadgeLine';
import { providerSettingsStyles as styles } from '../../layout/providerSettingsPresentation';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import type { ApiKeyCardProvider } from './apiKeyCardProvider';

/** Key icon, one status word and trailing actions: the single header for every API-key
 * account, in Settings (full) and in the model tabs (compact). The provider name lives
 * in the section heading above, so the header does not repeat it on screen. */
export function ApiKeyAccountHeader({
  provider,
  status,
  testID,
  badge,
  icon,
  details,
  trailing,
}: {
  readonly provider: Pick<ApiKeyCardProvider, 'displayName'>;
  readonly status: string;
  readonly testID: string;
  readonly badge?: string;
  /** Tile content. API key cards use the key icon; only the model tabs pass another. */
  readonly icon?: ReactNode;
  /** Compact mode: the status area toggles the account-management shortcut. */
  readonly details?: {
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly testID: string;
  };
  readonly trailing?: ReactNode;
}) {
  const line = (
    <TitleBadgeLine badge={badge}>
      <Text accessibilityLiveRegion="polite" testID={`${testID}-connection`}>
        {status}
      </Text>
    </TitleBadgeLine>
  );
  return (
    <View style={styles.header}>
      <View style={styles.icon}>
        {/* No vendor logos (user decision): the section heading names the provider. */}
        {icon ?? <AppSymbol name="key.fill" color={appColors.primary} />}
      </View>
      {details ? (
        <Pressable
          style={styles.copy}
          accessibilityRole="button"
          accessibilityLabel={[
            t('apiKeyCard.accountInfo', { provider: provider.displayName }),
            status,
            badge,
          ]
            .filter(Boolean)
            .join(', ')}
          accessibilityState={{ expanded: details.expanded }}
          onPress={details.onToggle}
          testID={details.testID}
        >
          {line}
        </Pressable>
      ) : (
        <View style={styles.copy}>{line}</View>
      )}
      {trailing}
    </View>
  );
}
