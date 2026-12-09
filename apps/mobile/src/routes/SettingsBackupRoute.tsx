import { useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Linking,
  StyleSheet,
  View,
  type ColorValue,
} from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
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
import {
  describeICloudBackupDisplay,
  type ICloudBackupDisplay,
  type ICloudBackupTone,
} from '../backup/iCloudBackupDisplay';
import {
  confirmAdoptAccount,
  confirmCellularBackup,
} from '../backup/iCloudBackupPrompts';
import type { ICloudBackupAction } from '../backup/iCloudBackupStatusCopy';
import {
  iCloudBackupController,
  useICloudBackupSnapshot,
} from '../backup/useICloudBackup';
import { SettingsNotificationToggleRow } from './SettingsNotificationToggleRow';

/** VoiceOver reads `>` and `·` as symbols; commas read as pauses. */
export function spokenBackupText(parts: readonly (string | undefined)[]) {
  return parts
    .filter((part): part is string => Boolean(part))
    .join(', ')
    .replace(/\s*[>·]\s*/g, ', ')
    .replace(/\.,/g, '.');
}

/** Backs up now, asking first on cellular data. Resolves after the run. */
async function backUpNow(adopt: boolean): Promise<void> {
  const controller = iCloudBackupController();
  const { network } = await controller.conditions();
  if (network === 'cellular' && !(await confirmCellularBackup())) return;
  const result = await controller.backUpNow({
    allowsCellularAccess: network === 'cellular',
    ...(adopt && { adoptAccount: true }),
  });
  if (result?.status === 'committed')
    AccessibilityInfo.announceForAccessibility(t('backup.done.announce'));
}

/** Moves backups to the signed-in account and keeps them automatic. */
async function adoptAccount(): Promise<void> {
  if (!(await confirmAdoptAccount())) return;
  await iCloudBackupController().setAutoBackup(true);
  await backUpNow(true);
}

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
    <NavigationRouteScrollView testID="settings-backup-scroll">
      <View style={styles.page}>
        <AdaptiveColumns
          routeKey="settings-backup"
          testID="settings-backup-layout"
          primary={
            <View style={styles.content} testID="settings-backup">
              <View style={styles.heading}>
                <PageHeading testID="settings-backup-title">
                  {t('backup.pageTitle')}
                </PageHeading>
                <Text style={styles.description}>
                  {t('backup.pageDescription')}
                </Text>
              </View>
              {showIntro ? <BackupIntroCard /> : null}
              <BackupStatusCard display={display} />
              {usable ? (
                <View style={styles.card}>
                  <SettingsNotificationToggleRow
                    testID="settings-backup-auto"
                    label={t('backup.autoBackup')}
                    hint={t('backup.autoBackupHint')}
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
              {unavailableInBuild ? null : (
                <View style={styles.notes} testID="settings-backup-notes">
                  <Text style={styles.note}>{t('backup.scope')}</Text>
                  <Text style={styles.note}>
                    {t('backup.deletedRetention')}
                  </Text>
                  <Text style={styles.note}>
                    {t('backup.newDeviceRequirement')}
                  </Text>
                </View>
              )}
            </View>
          }
        />
      </View>
    </NavigationRouteScrollView>
  );
}

/** First-run notice. The size of a first backup is not measured yet, so
 * the copy without a size is used. */
function BackupIntroCard() {
  const whereToTurnOff = t('backup.intro.whereToTurnOff');
  return (
    <View style={[styles.card, styles.padded]} testID="settings-backup-intro">
      <Text style={styles.cardTitle}>{t('backup.intro.title')}</Text>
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

const toneSymbol: Record<
  ICloudBackupTone,
  { name: string; color: ColorValue }
> = {
  neutral: { name: 'icloud', color: appColors.secondary },
  success: { name: 'checkmark.icloud', color: appColors.green },
  warning: { name: 'exclamationmark.icloud', color: appColors.warning },
  disabled: { name: 'icloud.slash', color: appColors.secondary },
};

function BackupStatusCard({ display }: { display: ICloudBackupDisplay }) {
  const [busy, setBusy] = useState(false);
  const [settingsError, setSettingsError] = useState(false);
  const working = useRef(false);
  const symbol = toneSymbol[display.tone];

  function perform(action: ICloudBackupAction) {
    if (working.current) return;
    if (action === 'openSettings') {
      setSettingsError(false);
      Linking.openSettings().catch(() => setSettingsError(true));
      return;
    }
    working.current = true;
    setBusy(true);
    const run =
      action === 'adoptAccount' || action === 'enableAutoBackup'
        ? adoptAccount()
        : backUpNow(false);
    run
      .catch(() => undefined)
      .finally(() => {
        working.current = false;
        setBusy(false);
      });
  }

  return (
    <View style={[styles.card, styles.padded]} testID="settings-backup-status">
      <View
        accessible
        accessibilityLabel={spokenBackupText([
          t('backup.statusLabel'),
          display.title,
          display.body,
        ])}
        accessibilityLiveRegion="polite"
        style={styles.statusRow}
        testID="settings-backup-state"
      >
        <AppSymbol name={symbol.name} size={22} color={symbol.color} />
        <View style={styles.statusText}>
          <Text style={styles.cardTitle} testID="settings-backup-state-title">
            {display.title}
          </Text>
          {display.body ? (
            <Text style={styles.body} testID="settings-backup-state-body">
              {display.body}
            </Text>
          ) : null}
        </View>
      </View>
      {display.skippedLarge ? (
        <View
          accessible
          accessibilityLabel={spokenBackupText([
            display.skippedLarge.title,
            display.skippedLarge.body,
          ])}
          style={styles.statusRow}
          testID="settings-backup-skipped-large"
        >
          <AppSymbol
            name="exclamationmark.circle"
            size={18}
            color={appColors.secondary}
          />
          <View style={styles.statusText}>
            <Text style={styles.body}>{display.skippedLarge.title}</Text>
            {display.skippedLarge.body ? (
              <Text style={styles.footnote}>{display.skippedLarge.body}</Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {display.actions.map((action, index) => (
        <AppButton
          key={action}
          busy={busy && action !== 'openSettings'}
          disabled={display.running}
          onPress={() => perform(action)}
          testID={`backup-action-${action}`}
          title={t(actionKeys[action])}
          variant={index === 0 ? 'primary' : 'secondary'}
        />
      ))}
      {settingsError ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID="backup-open-system-settings-error"
        >
          {t('settings.openSystemSettingsError')}
        </Text>
      ) : null}
    </View>
  );
}

const actionKeys = {
  backupNow: 'backup.action.backupNow',
  retry: 'backup.action.retry',
  openSettings: 'backup.action.openSettings',
  enableAutoBackup: 'backup.action.enableAutoBackup',
  adoptAccount: 'backup.action.adoptAccount',
} as const satisfies Record<ICloudBackupAction, string>;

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
  statusRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.md,
  },
  statusText: { flex: 1, gap: appSpacing.tight, minWidth: 0 },
  cardTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  footnote: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  hint: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    paddingBottom: appSpacing.lg,
    paddingHorizontal: appSpacing.lg,
  },
  notes: { gap: appSpacing.sm, paddingHorizontal: appSpacing.lg },
  note: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
