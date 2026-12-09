import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAuthorizationFailure } from '../healthkit/autoSyncSettings';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { HealthDataAuthorizationRecoveryNotice } from '../routes/HealthDataAuthorizationRecoveryNotice';
import { OnboardingStepIndicator } from './OnboardingStepIndicator';
import { onboardingStyles } from './onboardingStyles';
import { RecordSyncFeatureList } from './RecordSyncFeatureList';
import { useOnboardingColumn } from './useOnboardingColumn';
import type { RecordSyncOnboardingPort } from './recordSyncOnboardingPort';
import { useOnboardingHeaderFocus } from './useOnboardingHeaderFocus';

type Phase =
  | { readonly status: 'idle' | 'saving' | 'saveFailed' }
  | {
      readonly status: 'retryable';
      readonly authorizationFailure?: HealthKitAuthorizationFailure;
    };

/**
 * Record Sync turns on Health app automatic sync with the same save and access
 * request as Settings > Health data. The person enters the app as soon as the
 * iOS access sheet returns; the first import keeps running in the background.
 * Later writes only the completion mark: no selection and no permission.
 */
export function RecordSyncOnboardingScreen({
  port,
  features,
  initialSelection,
  step,
  totalSteps,
  onDone,
}: {
  readonly port: Pick<RecordSyncOnboardingPort, 'configure' | 'writeMark'>;
  readonly features: readonly HealthKitAutoSyncFeature[];
  readonly initialSelection: readonly HealthKitAutoSyncFeature[];
  readonly step: number;
  readonly totalSteps: number;
  readonly onDone: () => void;
}) {
  const title = useOnboardingHeaderFocus();
  const column = useOnboardingColumn();
  const [selected, setSelected] = useState(
    () => new Set(features.filter(f => initialSelection.includes(f))),
  );
  const [phase, setPhase] = useState<Phase>({ status: 'idle' });
  const inFlight = useRef(false);
  const finished = useRef(false);
  const saving = phase.status === 'saving';
  const failed = phase.status === 'saveFailed' || phase.status === 'retryable';
  const empty = selected.size === 0;
  const error =
    phase.status === 'saveFailed'
      ? t('onboarding.sync.saveFailed')
      : phase.status === 'retryable'
        ? t('onboarding.sync.retryable')
        : '';
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);

  // Completion runs once; a late configure result after entering is ignored.
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    port
      .writeMark('completed')
      .catch(() => {
        // The pending mark, if any, brings this step back next launch.
      })
      .finally(onDone);
  };

  async function enable() {
    if (inFlight.current || finished.current || selected.size === 0) return;
    inFlight.current = true;
    setPhase({ status: 'saving' });
    AccessibilityInfo.announceForAccessibility(
      t('onboarding.sync.savingAnnouncement'),
    );
    const chosen = features.filter(feature => selected.has(feature));
    try {
      await port.writeMark('pending');
    } catch {
      inFlight.current = false;
      setPhase({ status: 'saveFailed' });
      return;
    }
    let result;
    try {
      result = await port.configure(chosen, finish);
    } catch {
      result = { status: 'selection_save_failed' as const };
    }
    if (finished.current) return;
    inFlight.current = false;
    if (result.status === 'selection_save_failed')
      setPhase({ status: 'saveFailed' });
    else if (result.status === 'retryable')
      setPhase({
        status: 'retryable',
        authorizationFailure:
          'authorizationFailure' in result
            ? result.authorizationFailure
            : undefined,
      });
    // Any other result passed the access request, so the step is complete.
    else finish();
  }

  function later() {
    if (inFlight.current) return;
    inFlight.current = true;
    finish();
  }

  return (
    <SafeAreaLayout
      scrollable
      outerScrollIndicator
      scrollTestID="onboarding-sync-scroll"
      scrollContentStyle={[onboardingStyles.content, column]}
    >
      <OnboardingStepIndicator current={step} total={totalSteps} />
      <AppText
        ref={title}
        accessibilityRole="header"
        style={[
          onboardingStyles.title,
          totalSteps >= 2 && onboardingStyles.titleAfterSteps,
        ]}
      >
        {t('onboarding.sync.title')}
      </AppText>
      <AppText style={onboardingStyles.secondaryBody}>
        {t('onboarding.sync.description')}
      </AppText>
      <AppText style={styles.summary} testID="onboarding-sync-summary">
        {t('onboarding.sync.selectionSummary', {
          selected: selected.size,
          total: features.length,
        })}
      </AppText>
      <RecordSyncFeatureList
        features={features}
        selected={selected}
        disabled={saving}
        onToggle={feature =>
          setSelected(previous => {
            const next = new Set(previous);
            if (!next.delete(feature)) next.add(feature);
            return next;
          })
        }
      />
      <AppText style={onboardingStyles.footnote}>
        {t('settings.healthData.localOnly')}
      </AppText>
      <AppText style={onboardingStyles.footnote}>
        {t('onboarding.sync.permissionHint')}
      </AppText>
      {empty ? (
        <AppText
          accessibilityLiveRegion="polite"
          style={styles.hint}
          testID="onboarding-sync-empty"
        >
          {t('onboarding.sync.emptySelectionHint')}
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
        accessibilityHint={
          empty ? t('onboarding.sync.emptySelectionHint') : undefined
        }
        disabled={empty}
        busy={saving}
        onPress={() => {
          // The first import can outlive this screen; do not hold the press.
          enable().catch(() => {});
        }}
      />
      <AppButton
        testID="onboarding-sync-later"
        title={t('onboarding.sync.later')}
        variant="cancel"
        disabled={saving}
        onPress={later}
      />
    </SafeAreaLayout>
  );
}

const styles = StyleSheet.create({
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
