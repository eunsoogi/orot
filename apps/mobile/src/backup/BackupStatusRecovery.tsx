import { StyleSheet, View } from 'react-native';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import type { BackupPreparationDisplayState } from './useBackupPreparation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

function messageKey(state: BackupPreparationDisplayState) {
  switch (state) {
    case 'checking':
      return 'backup.status.checking';
    case 'ready':
      return 'backup.status.ready';
    case 'recoveryRequired':
      return 'backup.status.recoveryRequired';
    case 'unavailable':
      return 'backup.status.unavailable';
  }
}

interface BackupStatusRecoveryProps {
  readonly state: BackupPreparationDisplayState;
  readonly onRetry: () => Promise<void>;
}

/** Shows the app-owned preparation result only in Settings; preparation starts at launch. */
export default function BackupStatusRecovery({
  state,
  onRetry,
}: BackupStatusRecoveryProps) {
  const label = t('backup.prepare');
  const hasDock = useNavigationRouteActions([
    {
      id: 'prepare-backup',
      label,
      accessibilityLabel: label,
      testID: 'backup-prepare',
      systemImageName: 'arrow.clockwise',
      disabled: state === 'checking',
      busy: state === 'checking',
      onPress: onRetry,
    },
  ]);
  return (
    <View
      accessibilityLabel={t('backup.title')}
      style={styles.container}
      testID="backup-status-recovery"
    >
      <Text accessibilityRole="header" style={styles.title}>
        {t('backup.title')}
      </Text>
      <Text style={styles.copy}>{t('backup.description')}</Text>
      <Text
        accessibilityLiveRegion="polite"
        style={styles.copy}
        testID="backup-status-message"
      >
        {t(messageKey(state))}
      </Text>
      <Text style={styles.copy}>{t('backup.settingsPath')}</Text>
      {!hasDock ? (
        <Button
          disabled={state === 'checking'}
          onPress={onRetry}
          testID="backup-prepare"
          title={t('backup.prepare')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: appSpacing.compact },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  copy: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
