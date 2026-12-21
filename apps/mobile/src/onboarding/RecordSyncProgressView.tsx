import { useEffect, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import {
  ClassificationCircleSlot,
  classificationCircleGeometry,
} from '../medicalAppointments/ClassificationCircle';
import { ClassificationProgressRing } from '../medicalAppointments/ClassificationProgressRing';
import { OnboardingStepIndicator } from './OnboardingStepIndicator';
import {
  RecordSyncPartialFailureBanner,
  RecordSyncProgressActions,
} from './RecordSyncProgressActions';
import {
  ONBOARDING_COLUMN_WIDTH,
  useOnboardingColumn,
} from './useOnboardingColumn';
import { useOnboardingHeaderFocus } from './useOnboardingHeaderFocus';
import type { SyncProgressViewState } from './useRecordSyncRun';

/**
 * Circular initial-sync progress stage shared across preparing, syncing, slow,
 * completed and partialFailure states. Uses a fixed non-scroll layout at normal
 * text sizes and falls back to an outer-indicator scroll view on large text,
 * short panes (such as a horizontal Duo fold), or measured overflow so buttons
 * and banners are never clipped.
 */
export function RecordSyncProgressView({
  progress,
  step,
  totalSteps,
  onEnterApp,
  onRetry,
}: {
  readonly progress: SyncProgressViewState;
  readonly step: number;
  readonly totalSteps: number;
  readonly onEnterApp: () => void;
  readonly onRetry: () => void;
}) {
  const window = useWindowDimensions();
  const column = useOnboardingColumn();
  const titleRef = useOnboardingHeaderFocus(
    progress.stage === 'partialFailure' ? 'partialFailure' : 'progress',
  );
  const [viewport, setViewport] = useState({
    width: window.width,
    height: window.height,
  });
  const [overflowDetected, setOverflowDetected] = useState(false);

  // Reset the overflow latch only when the viewport or text scale changes.
  useEffect(() => {
    setOverflowDetected(false);
  }, [viewport.width, viewport.height, window.fontScale]);

  const stageWidth = Math.max(
    44,
    Math.min(ONBOARDING_COLUMN_WIDTH, viewport.width) - 2 * appSpacing.xxl,
  );
  const availableStageHeight = Math.max(
    120,
    Math.round(viewport.height * 0.34),
  );
  const geometry = classificationCircleGeometry(
    stageWidth,
    availableStageHeight,
    window.fontScale,
  );
  const needsScroll =
    window.fontScale >= 1.5 || viewport.height < 520 || overflowDetected;

  const preparing = progress.stage === 'preparing';
  const completed = progress.stage === 'completed';
  const partialFailure = progress.stage === 'partialFailure';
  const slow = progress.slow && !completed && !partialFailure;

  const ringLabel = preparing
    ? t('onboarding.sync.progressRingPreparingLabel')
    : completed
      ? t('onboarding.sync.progressRingCompletedLabel')
      : partialFailure
        ? t('onboarding.sync.progressRingPartialFailureLabel')
        : t('onboarding.sync.progressRingLabel');

  const titleText = completed
    ? t('onboarding.sync.completedTitle')
    : partialFailure
      ? t('onboarding.sync.partialFailureTitle')
      : t('onboarding.sync.progressTitle');

  const countText = preparing
    ? t('onboarding.sync.progressPreparing')
    : t('onboarding.sync.progressCount', {
        total: progress.total,
        completed: progress.succeeded,
      });

  const body = (
    <View style={styles.center}>
      <View style={[styles.ringFrame, { height: geometry.size }]}>
        <ClassificationCircleSlot size={geometry.size} centerOffset={0}>
          <ClassificationProgressRing
            classified={progress.succeeded}
            total={progress.total}
            size={geometry.size}
            mode={preparing ? 'indeterminate' : 'determinate'}
            tone={partialFailure ? 'warning' : 'active'}
            animateIndeterminate
            showStatusSymbol={partialFailure}
            accessibilityLabel={ringLabel}
            testIDPrefix="onboarding-sync-progress"
          />
        </ClassificationCircleSlot>
      </View>
      <AppText
        ref={titleRef}
        accessibilityRole="header"
        style={styles.title}
        testID="onboarding-sync-progress-title"
      >
        {titleText}
      </AppText>
      <AppText
        style={[
          styles.count,
          preparing || partialFailure
            ? styles.countSecondary
            : styles.countActive,
        ]}
        testID="onboarding-sync-progress-count"
      >
        {countText}
      </AppText>
      {partialFailure ? (
        <RecordSyncPartialFailureBanner />
      ) : !completed ? (
        <AppText
          style={slow ? styles.slowNote : styles.note}
          testID="onboarding-sync-progress-note"
        >
          {slow
            ? t('onboarding.sync.slowNote')
            : t('onboarding.sync.progressNote')}
        </AppText>
      ) : null}
    </View>
  );

  const actions = (
    <RecordSyncProgressActions
      partialFailure={partialFailure}
      slow={slow}
      completed={completed}
      onRetry={onRetry}
      onEnterApp={onEnterApp}
    />
  );

  return (
    <View
      style={styles.viewport}
      testID="onboarding-sync-progress-stage"
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          setViewport(prev =>
            prev.width === width && prev.height === height
              ? prev
              : { width, height },
          );
        }
      }}
    >
      {needsScroll ? (
        <SafeAreaLayout
          scrollable
          outerScrollIndicator
          scrollTestID="onboarding-sync-progress-scroll"
          scrollContentStyle={[styles.column, styles.scrollGrow, column]}
        >
          <OnboardingStepIndicator current={step} total={totalSteps} />
          {body}
          {actions}
        </SafeAreaLayout>
      ) : (
        <SafeAreaLayout scrollable={false}>
          <View
            style={[styles.column, styles.viewport, column]}
            onLayout={event => {
              if (event.nativeEvent.layout.height > viewport.height + 1) {
                setOverflowDetected(true);
              }
            }}
          >
            <OnboardingStepIndicator current={step} total={totalSteps} />
            <View style={styles.fixedMiddle}>{body}</View>
            {actions}
          </View>
        </SafeAreaLayout>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  scrollGrow: { flexGrow: 1 },
  column: {
    width: '100%',
    maxWidth: ONBOARDING_COLUMN_WIDTH,
    alignSelf: 'center',
    padding: appSpacing.xxl,
    justifyContent: 'space-between',
    gap: appSpacing.lg,
  },
  fixedMiddle: { flex: 1, minHeight: 0, justifyContent: 'center' },
  center: { alignItems: 'center', gap: appSpacing.md },
  ringFrame: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  title: {
    ...appTypography.title1,
    color: appColors.text,
    textAlign: 'center',
  },
  count: {
    ...appTypography.headline,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  countActive: { color: appColors.primaryText },
  countSecondary: { color: appColors.secondary },
  note: {
    ...appTypography.subhead,
    color: appColors.secondary,
    textAlign: 'center',
  },
  slowNote: {
    ...appTypography.subhead,
    color: appColors.text,
    textAlign: 'center',
  },
});
