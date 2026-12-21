import { StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { HealthDataAuthorizationRecoveryNotice } from '../routes/HealthDataAuthorizationRecoveryNotice';
import type { RecordSyncOnboardingVariant } from './firstRunOnboardingPlan';
import { OnboardingStepIndicator } from './OnboardingStepIndicator';
import { onboardingStyles } from './onboardingStyles';
import { RecordSyncSelectBody } from './RecordSyncSelectBody';
import { useOnboardingColumn } from './useOnboardingColumn';
import { useOnboardingHeaderFocus } from './useOnboardingHeaderFocus';
import type { SelectPhase } from './useRecordSyncRun';

/**
 * Selection stage of Record Sync onboarding in its three layouts:
 * combined (Health app + Calendar), healthOnly, and calendarOnly.
 */
export function RecordSyncSelectView({
  variant,
  features,
  selectedHealth,
  calendarSelected,
  onToggleHealth,
  onToggleCalendar,
  phase,
  error,
  step,
  totalSteps,
  onEnable,
  onLater,
}: {
  readonly variant: RecordSyncOnboardingVariant;
  readonly features: readonly HealthKitAutoSyncFeature[];
  readonly selectedHealth: ReadonlySet<HealthKitAutoSyncFeature>;
  readonly calendarSelected: boolean;
  readonly onToggleHealth: (feature: HealthKitAutoSyncFeature) => void;
  readonly onToggleCalendar: () => void;
  readonly phase: SelectPhase;
  readonly error: string;
  readonly step: number;
  readonly totalSteps: number;
  readonly onEnable: () => void;
  readonly onLater: () => void;
}) {
  const titleRef = useOnboardingHeaderFocus();
  const column = useOnboardingColumn();
  const saving = phase.status === 'saving';
  const failed = phase.status === 'saveFailed' || phase.status === 'retryable';
  const totalCount =
    variant === 'combined' ? features.length + 1 : features.length;
  const selectedCount =
    variant === 'combined'
      ? selectedHealth.size + (calendarSelected ? 1 : 0)
      : selectedHealth.size;
  const empty = variant !== 'calendarOnly' && selectedCount === 0;
  const emptyHint =
    variant === 'combined'
      ? t('onboarding.sync.emptySelectionHintCombined')
      : t('onboarding.sync.emptySelectionHint');
  const titleText =
    variant === 'combined'
      ? t('onboarding.sync.titleCombined')
      : variant === 'calendarOnly'
        ? t('onboarding.sync.titleCalendarOnly')
        : t('onboarding.sync.title');
  const descriptionText =
    variant === 'combined'
      ? t('onboarding.sync.descriptionCombined')
      : variant === 'calendarOnly'
        ? t('onboarding.sync.descriptionCalendarOnly')
        : t('onboarding.sync.description');

  return (
    <SafeAreaLayout
      scrollable
      outerScrollIndicator
      scrollTestID="onboarding-sync-scroll"
      scrollContentStyle={[onboardingStyles.content, column]}
    >
      <OnboardingStepIndicator current={step} total={totalSteps} />
      {variant === 'calendarOnly' ? (
        <View style={styles.badgeWrap}>
          <View
            style={styles.calendarBadge}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <AppSymbol
              name="calendar"
              size={30}
              color={appColors.primaryText}
            />
          </View>
        </View>
      ) : null}
      <AppText
        ref={titleRef}
        accessibilityRole="header"
        style={[
          onboardingStyles.title,
          (totalSteps >= 2 || variant === 'calendarOnly') &&
            onboardingStyles.titleAfterSteps,
        ]}
      >
        {titleText}
      </AppText>
      <AppText style={onboardingStyles.secondaryBody}>
        {descriptionText}
      </AppText>

      {variant !== 'calendarOnly' ? (
        <AppText style={styles.summary} testID="onboarding-sync-summary">
          {t('onboarding.sync.selectionSummary', {
            selected: selectedCount,
            total: totalCount,
          })}
        </AppText>
      ) : null}

      <RecordSyncSelectBody
        variant={variant}
        features={features}
        selectedHealth={selectedHealth}
        calendarSelected={calendarSelected}
        saving={saving}
        onToggleHealth={onToggleHealth}
        onToggleCalendar={onToggleCalendar}
      />

      {empty ? (
        <AppText
          accessibilityLiveRegion="polite"
          style={styles.hint}
          testID="onboarding-sync-empty"
        >
          {emptyHint}
        </AppText>
      ) : null}

      {error ? (
        <View style={styles.error} testID="onboarding-sync-error">
          <AppText accessibilityRole="alert" style={styles.errorText}>
            {error}
          </AppText>
          {phase.status === 'retryable' && phase.authorizationFailure ? (
            <HealthDataAuthorizationRecoveryNotice
              failure={phase.authorizationFailure}
            />
          ) : null}
        </View>
      ) : null}

      <AppButton
        testID="onboarding-sync-enable"
        title={
          saving
            ? t('settings.healthData.saving')
            : failed
              ? t('assistantAppearance.retry')
              : t('onboarding.sync.enable')
        }
        accessibilityHint={empty ? emptyHint : undefined}
        disabled={empty}
        busy={saving}
        onPress={onEnable}
      />
      <AppButton
        testID="onboarding-sync-later"
        title={t('onboarding.sync.later')}
        variant="cancel"
        disabled={saving}
        onPress={onLater}
      />
    </SafeAreaLayout>
  );
}

const styles = StyleSheet.create({
  badgeWrap: { alignItems: 'center', marginTop: appSpacing.xxl },
  calendarBadge: {
    width: 64,
    height: 64,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summary: { ...appTypography.footnoteStrong, color: appColors.secondary },
  hint: { ...appTypography.subhead, color: appColors.secondary },
  error: {
    backgroundColor: appColors.dangerSurface,
    borderRadius: appRadii.md,
    padding: appSpacing.md,
    gap: appSpacing.sm,
  },
  errorText: { ...appTypography.subhead, color: appColors.danger },
});
