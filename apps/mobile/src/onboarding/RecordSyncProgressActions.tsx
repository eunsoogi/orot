import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/** Warning alert shown when one or more initial sync units fail. */
export function RecordSyncPartialFailureBanner() {
  return (
    <View style={styles.warningBanner} testID="onboarding-sync-partial-banner">
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AppSymbol
          name="exclamationmark.circle.fill"
          size={18}
          color={appColors.warning}
        />
      </View>
      <AppText accessibilityRole="alert" style={styles.warningText}>
        {t('onboarding.sync.partialFailureMessage')}
      </AppText>
    </View>
  );
}

/** Bottom action cluster for the initial sync progress stage. */
export function RecordSyncProgressActions({
  partialFailure,
  slow,
  completed,
  onRetry,
  onEnterApp,
}: {
  readonly partialFailure: boolean;
  readonly slow: boolean;
  readonly completed: boolean;
  readonly onRetry: () => void;
  readonly onEnterApp: () => void;
}) {
  return (
    <View style={styles.actions}>
      {partialFailure ? (
        <>
          <AppButton
            testID="onboarding-sync-retry"
            title={t('assistantAppearance.retry')}
            variant="primary"
            onPress={onRetry}
          />
          <AppButton
            testID="onboarding-sync-enter-app"
            title={t('onboarding.sync.enterApp')}
            variant="secondary"
            onPress={onEnterApp}
          />
        </>
      ) : slow ? (
        <>
          <AppButton
            testID="onboarding-sync-enter-app"
            title={t('onboarding.sync.enterApp')}
            variant="primary"
            onPress={onEnterApp}
          />
          <AppText style={styles.actionHint}>
            {t('onboarding.sync.slowHint')}
          </AppText>
        </>
      ) : (
        <>
          <AppButton
            testID="onboarding-sync-skip-wait"
            title={t('onboarding.sync.startWithoutWaiting')}
            variant="secondary"
            disabled={completed}
            onPress={onEnterApp}
          />
          <AppText style={styles.actionHint}>
            {t('onboarding.sync.startWithoutWaitingHint')}
          </AppText>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  warningBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.sm,
    backgroundColor: appColors.warningSurface,
    borderRadius: appRadii.md,
    padding: appSpacing.md,
  },
  warningText: {
    ...appTypography.subhead,
    color: appColors.warning,
    flex: 1,
    minWidth: 0,
  },
  actions: { gap: appSpacing.sm },
  actionHint: {
    ...appTypography.footnote,
    color: appColors.secondary,
    textAlign: 'center',
  },
});
