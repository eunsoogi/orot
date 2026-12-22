import { StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import type { RecordSyncOnboardingVariant } from './firstRunOnboardingPlan';
import { onboardingStyles } from './onboardingStyles';
import {
  RecordSyncChoiceList,
  RecordSyncFeatureList,
} from './RecordSyncFeatureList';

/** Variant-specific selection cards and explanatory notes for Record Sync. */
export function RecordSyncSelectBody({
  variant,
  features,
  selectedHealth,
  calendarSelected,
  saving,
  onToggleHealth,
  onToggleCalendar,
}: {
  readonly variant: RecordSyncOnboardingVariant;
  readonly features: readonly HealthKitAutoSyncFeature[];
  readonly selectedHealth: ReadonlySet<HealthKitAutoSyncFeature>;
  readonly calendarSelected: boolean;
  readonly saving: boolean;
  readonly onToggleHealth: (feature: HealthKitAutoSyncFeature) => void;
  readonly onToggleCalendar: () => void;
}) {
  if (variant === 'combined') {
    return (
      <>
        <View style={styles.group}>
          <AppText
            accessibilityRole="header"
            style={styles.groupHeading}
            testID="onboarding-sync-group-health"
          >
            {t('onboarding.sync.groupHealth')}
          </AppText>
          <RecordSyncFeatureList
            features={features}
            selected={selectedHealth}
            disabled={saving}
            onToggle={onToggleHealth}
          />
        </View>
        <View style={styles.group}>
          <AppText
            accessibilityRole="header"
            style={styles.groupHeading}
            testID="onboarding-sync-group-calendar"
          >
            {t('onboarding.sync.groupCalendar')}
          </AppText>
          <RecordSyncChoiceList
            disabled={saving}
            items={[
              {
                id: 'calendar',
                label: t('onboarding.sync.calendarItem'),
                checked: calendarSelected,
                testID: 'onboarding-sync-feature-calendar',
                onToggle: onToggleCalendar,
              },
            ]}
          />
        </View>
        <View style={styles.notes}>
          <AppText style={onboardingStyles.footnote}>
            {t('settings.healthData.localOnly')}
          </AppText>
          <AppText style={onboardingStyles.footnote}>
            {t('onboarding.sync.calendarNote')}
          </AppText>
          <AppText style={onboardingStyles.footnote}>
            {t('onboarding.sync.aiClassificationNote')}
          </AppText>
          <AppText style={onboardingStyles.footnote}>
            {t('onboarding.sync.permissionHintCombined')}
          </AppText>
        </View>
      </>
    );
  }

  if (variant === 'healthOnly') {
    return (
      <>
        <RecordSyncFeatureList
          features={features}
          selected={selectedHealth}
          disabled={saving}
          onToggle={onToggleHealth}
        />
        <AppText style={onboardingStyles.footnote}>
          {t('settings.healthData.localOnly')}
        </AppText>
        <AppText style={onboardingStyles.footnote}>
          {t('onboarding.sync.permissionHint')}
        </AppText>
      </>
    );
  }

  return (
    <View style={styles.infoCard} testID="onboarding-sync-calendar-notes">
      <AppText style={styles.infoItem}>
        {t('onboarding.sync.calendarNote')}
      </AppText>
      <View style={styles.divider} />
      <AppText style={styles.infoItem}>
        {t('onboarding.sync.aiClassificationNote')}
      </AppText>
      <View style={styles.divider} />
      <AppText style={styles.infoItem}>
        {t('onboarding.sync.permissionHintCalendarOnly')}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  groupHeading: { ...appTypography.footnoteStrong, color: appColors.secondary },
  notes: { gap: appSpacing.sm },
  infoCard: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
    gap: appSpacing.md,
  },
  infoItem: { ...appTypography.subhead, color: appColors.secondary },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: appColors.border,
  },
});
