import { StyleSheet, View, type TextStyle } from 'react-native';
import { t, type TranslationKey } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import {
  startLocalDataClear,
  useAnnounceLocalDataClear,
  useLocalDataClearReport,
  useLocalDataClearStatus,
  type LocalDataClearStatus,
} from '../localDataClear/localDataClearSession';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { presentConfirmation } from '../ui/confirmDialog';
import {
  SettingsSubsection,
  settingsSubsectionStyles,
} from './SettingsSubsection';

const start = () => {
  startLocalDataClear().catch(() => undefined);
};

function confirm() {
  presentConfirmation(
    t('deleteAllData.confirmTitle'),
    t('deleteAllData.confirmMessage'),
    [
      { text: t('deleteAllData.cancel'), style: 'cancel' },
      { text: t('deleteAllData.action'), style: 'destructive', onPress: start },
    ],
  );
}

/** '설정 > 모든 데이터 지우기': says what goes and what stays, then asks once. */
export function SettingsDeleteDataRoute() {
  const status = useLocalDataClearStatus();
  useLocalDataClearReport();
  const running = status === 'running';
  // Nothing may be saved until the next attempt could handle the files.
  const held = running || status === 'unsettled';
  const finished = status === 'removed' || status === 'pending';
  const message =
    status === 'idle'
      ? null
      : t(
          status === 'unsettled'
            ? 'deleteAllData.pending'
            : `deleteAllData.${status}`,
        );
  useAnnounceLocalDataClear(message);
  useNavigationLeaveStateRegistration({
    canLeave: !held,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: held,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView testID="settings-delete-data-scroll">
      <AdaptiveColumns
        routeKey="settings-delete-data"
        testID="settings-delete-data-layout"
        primary={
          <View style={styles.content} testID="settings-delete-data">
            <PageHeading testID="settings-delete-data-title">
              {t('deleteAllData.title')}
            </PageHeading>
            {finished ? null : (
              <>
                <Explanation
                  title="deleteAllData.deletedTitle"
                  body="deleteAllData.deleted"
                />
                <Explanation
                  title="deleteAllData.keptTitle"
                  body="deleteAllData.kept"
                />
                <View style={styles.notes}>
                  <Text style={styles.body}>
                    {t('deleteAllData.backupNote')}
                  </Text>
                  <Text style={styles.body}>
                    {t('deleteAllData.importNote')}
                  </Text>
                </View>
              </>
            )}
            {message === null ? null : (
              <Text
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                style={[styles.status, statusColors[status]]}
                testID="settings-delete-data-status"
              >
                {message}
              </Text>
            )}
            {finished ? null : (
              <AppButton
                busy={running}
                onPress={confirm}
                testID="settings-delete-data-confirm"
                title={t('deleteAllData.action')}
                variant="destructive"
              />
            )}
          </View>
        }
      />
    </NavigationRouteScrollView>
  );
}

function Explanation({
  title,
  body,
}: {
  readonly title: TranslationKey;
  readonly body: TranslationKey;
}) {
  return (
    <SettingsSubsection title={t(title)}>
      <View style={[settingsSubsectionStyles.card, styles.card]}>
        <Text style={styles.body}>{t(body)}</Text>
      </View>
    </SettingsSubsection>
  );
}

/** A refusal is no error: nothing was tried, and waiting is enough. */
const refused = { color: appColors.warning };
const statusColors: Partial<Record<LocalDataClearStatus, TextStyle>> = {
  failed: { color: appColors.danger },
  recording: refused,
  voice: refused,
  backup: refused,
};

const styles = StyleSheet.create({
  content: {
    width: '100%',
    gap: appSpacing.xl,
    minWidth: 0,
    ...settingsPageStyles.inset,
    paddingBottom: 28 - NAVIGATION_CONTENT_GAP,
  },
  card: { paddingVertical: appSpacing.md },
  notes: { gap: appSpacing.sm },
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  status: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
  },
});
