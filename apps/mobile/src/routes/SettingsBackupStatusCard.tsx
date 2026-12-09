import { useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Linking,
  StyleSheet,
  View,
  type ColorValue,
} from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { adoptAccount, backUpNow } from '../backup/iCloudBackupActions';
import type {
  ICloudBackupDisplay,
  ICloudBackupTone,
} from '../backup/iCloudBackupDisplay';
import type { ICloudBackupAction } from '../backup/iCloudBackupStatusCopy';

/** VoiceOver reads `>` and `·` as symbols; commas read as pauses. */
export function spokenBackupText(parts: readonly (string | undefined)[]) {
  return parts
    .filter((part): part is string => Boolean(part))
    .join(', ')
    .replace(/\s*[>·]\s*/g, ', ')
    .replace(/\.,/g, '.');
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

const actionKeys = {
  backupNow: 'backup.action.backupNow',
  retry: 'backup.action.retry',
  openSettings: 'backup.action.openSettings',
  enableAutoBackup: 'backup.action.enableAutoBackup',
  adoptAccount: 'backup.action.adoptAccount',
} as const satisfies Record<ICloudBackupAction, string>;

/** The backup state, any skipped large files, and the actions for it. */
export function BackupStatusCard({
  display,
}: {
  display: ICloudBackupDisplay;
}) {
  const [busy, setBusy] = useState(false);
  const [settingsError, setSettingsError] = useState(false);
  const working = useRef(false);
  const symbol = toneSymbol[display.tone];

  function perform(action: ICloudBackupAction) {
    if (working.current) return;
    if (action === 'openSettings') {
      setSettingsError(false);
      Linking.openSettings().catch(() => {
        setSettingsError(true);
        AccessibilityInfo.announceForAccessibility(
          t('settings.openSystemSettingsError'),
        );
      });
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
    <View style={styles.card} testID="settings-backup-status">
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

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.md,
    overflow: 'hidden',
    gap: appSpacing.md,
    padding: appSpacing.lg,
  },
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
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
