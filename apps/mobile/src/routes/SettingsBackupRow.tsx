import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { backupNeedsAttention } from '../backup/iCloudBackupPolicy';
import { useICloudBackupSnapshot } from '../backup/useICloudBackup';
import { SettingsRouteRow } from './SettingsRouteRows';

/**
 * The combined permissions and sync entry. A cause the person must fix adds an icon and
 * '확인 필요' before the chevron; color alone never carries it (design §4).
 */
export function SettingsBackupRow({
  onPress,
}: {
  readonly onPress: () => void;
}) {
  const snapshot = useICloudBackupSnapshot();
  const attention =
    !snapshot.unavailableInBuild &&
    snapshot.status !== undefined &&
    backupNeedsAttention(snapshot.status, Date.now());
  return (
    <SettingsRouteRow
      onPress={onPress}
      symbol="checkmark.shield"
      testID="settings-open-permissions-and-sync"
      title={t('settings.permissionsAndSync')}
      tone="green"
      {...(attention && {
        accessibilityLabel: `${t('settings.permissionsAndSync')}, ${t('backup.badge.a11y')}`,
        accessory: (
          <View style={styles.badge} testID="settings-backup-attention">
            <AppSymbol
              name="exclamationmark.circle.fill"
              size={14}
              color={appColors.warning}
            />
            <Text style={styles.badgeText}>
              {t('backup.badge.needsAttention')}
            </Text>
          </View>
        ),
      })}
    />
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.tight,
  },
  badgeText: { color: appColors.warning, fontSize: appFontSizes.subhead },
});
