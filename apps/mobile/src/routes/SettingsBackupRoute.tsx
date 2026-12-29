import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { adoptAccount } from '../backup/iCloudBackupActions';
import { describeICloudBackupDisplay } from '../backup/iCloudBackupDisplay';
import {
  iCloudBackupController,
  useICloudBackupSnapshot,
} from '../backup/useICloudBackup';
import { settingsSubsectionStyles } from './SettingsSubsection';
import { SettingsNotificationToggleRow } from './SettingsNotificationToggleRow';
import { BackupStatusCard, spokenBackupText } from './SettingsBackupStatusCard';

export { spokenBackupText };

/** '설정 > 백업과 복구' (design §4). The controller keeps running when this
 * page closes, so leaving it never interrupts a backup. */
export function SettingsBackupRoute() {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView testID="settings-backup-scroll">
      <View style={styles.page}>
        <AdaptiveColumns
          routeKey="settings-backup"
          testID="settings-backup-layout"
          primary={
            <View style={styles.content} testID="settings-backup">
              <SettingsBackupSection />
            </View>
          }
        />
      </View>
    </NavigationRouteScrollView>
  );
}

/** Reuses the identical backup controller and confirmation UI on either route. */
export function SettingsBackupSection({
  embedded = false,
}: {
  readonly embedded?: boolean;
}) {
  const snapshot = useICloudBackupSnapshot();
  const display = describeICloudBackupDisplay({ ...snapshot, now: Date.now() });
  const { status, unavailableInBuild } = snapshot;
  const usable = !unavailableInBuild && status !== undefined;
  const showIntro =
    usable && !status.introAcknowledged && status.lastSuccessAt === undefined;
  // A backup stopped by an account change is not running automatically.
  const autoBackup =
    status?.autoBackup === true && status.lastErrorCode !== 'accountChanged';

  return (
    <>
      <View style={styles.heading}>
        {embedded ? (
          <Text
            accessibilityRole="header"
            style={settingsSubsectionStyles.heading}
            testID="settings-backup-title"
          >
            {t('backup.pageTitle')}
          </Text>
        ) : (
          <PageHeading testID="settings-backup-title">
            {t('backup.pageTitle')}
          </PageHeading>
        )}
        <Text style={styles.description}>{t('backup.pageDescription')}</Text>
        {/* App deletion affects the local copy even when this build cannot back up. */}
        <Text style={styles.note}>{t('backup.appDeletionRisk')}</Text>
      </View>
      {showIntro ? <BackupIntroCard /> : null}
      <BackupStatusCard display={display} />
      {usable ? (
        <View style={styles.card}>
          <SettingsNotificationToggleRow
            testID="settings-backup-auto"
            label={t('backup.autoBackup')}
            disabled={snapshot.running}
            value={autoBackup}
            onToggle={() => {
              const run = autoBackup
                ? iCloudBackupController().setAutoBackup(false)
                : status.lastErrorCode === 'accountChanged'
                  ? adoptAccount()
                  : iCloudBackupController().setAutoBackup(true);
              run.catch(() => undefined);
            }}
          />
          <Text style={styles.hint}>{t('backup.autoBackupHint')}</Text>
        </View>
      ) : null}
      {unavailableInBuild ? (
        <MoveToNewDeviceNotice />
      ) : (
        <View style={styles.notes} testID="settings-backup-notes">
          <Text style={styles.note}>{t('backup.scope')}</Text>
          <Text style={styles.note}>{t('backup.deletedRetention')}</Text>
          <Text style={styles.note}>{t('backup.newDeviceRequirement')}</Text>
        </View>
      )}
    </>
  );
}

/** Without Orot's own backup only an encrypted computer backup moves the
 * records with their key, so this stays on the page and has no dismissal. */
function MoveToNewDeviceNotice() {
  return (
    <View
      style={[styles.card, styles.padded]}
      testID="settings-backup-move-notice"
    >
      <Text accessibilityRole="header" style={settingsSubsectionStyles.heading}>
        {t('backup.move.title')}
      </Text>
      <Text style={styles.body}>{t('backup.move.body')}</Text>
    </View>
  );
}

/** First-run notice. The size of a first backup is not measured yet, so
 * the copy without a size is used. */
function BackupIntroCard() {
  const whereToTurnOff = t('backup.intro.whereToTurnOff');
  return (
    <View style={[styles.card, styles.padded]} testID="settings-backup-intro">
      <Text style={settingsSubsectionStyles.heading}>
        {t('backup.intro.title')}
      </Text>
      <Text style={styles.body}>{t('backup.intro.bodyNoSize')}</Text>
      <Text
        accessibilityLabel={spokenBackupText([whereToTurnOff])}
        style={styles.body}
      >
        {whereToTurnOff}
      </Text>
      <AppButton
        onPress={() => iCloudBackupController().acknowledgeIntro()}
        size="compact"
        testID="settings-backup-intro-ok"
        title={t('backup.intro.ok')}
        variant="secondary"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1 },
  content: {
    width: '100%',
    gap: appSpacing.xl,
    minWidth: 0,
    ...settingsPageStyles.inset,
    paddingBottom: 28 - NAVIGATION_CONTENT_GAP,
  },
  heading: { gap: appSpacing.sm },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.md,
    overflow: 'hidden',
  },
  padded: { gap: appSpacing.md, padding: appSpacing.lg },
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  hint: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    paddingBottom: appSpacing.lg,
    paddingHorizontal: appSpacing.lg,
  },
  notes: { gap: appSpacing.sm, paddingHorizontal: appSpacing.lg },
  note: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});
