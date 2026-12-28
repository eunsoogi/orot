import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  View,
  type Text as NativeText,
} from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { ClassificationMovingStage } from '../medicalAppointments/ClassificationMovingStage';

/** Completed-state copy and recovery exit shown once analysis settles on screen. */
export interface DietMenuAnalysisCompletionNotice {
  readonly title: string;
  readonly summary?: string;
  readonly actionTitle: string;
  /** True while waiting for an explicit skip's alert acknowledgement before recovery activates. */
  readonly actionDisabled?: boolean;
  readonly focusKey?: string;
}

/** Uses Schedule's measured stage and announces counts without naming a model. */
export function DietMenuAnalysisProgress({
  finished,
  total,
  photoCount,
  reached = 0,
  split = false,
  completion = null,
  onSkip,
}: {
  readonly finished: number;
  readonly total: number;
  /** Photos of the meal being sent now, when known. */
  readonly photoCount: number | null;
  /** Photos up to the request on its way. It is shown, never announced per request. */
  readonly reached?: number;
  /** The meal needs more than one request, so the text says how far they got. */
  readonly split?: boolean;
  /** Present once analysis settled so stale analyzing copy clears and exit stays usable. */
  readonly completion?: DietMenuAnalysisCompletionNotice | null;
  readonly onSkip: () => void;
}) {
  const [viewportHeight, setViewportHeight] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);
  // A short pane or larger type may overflow; keep the caption and action reachable together.
  const scrollEnabled = viewportHeight > 0 && pageHeight > viewportHeight + 1;
  const several = total > 1;
  const completed = completion !== null;
  const current = Math.min(finished + 1, total);
  const counter = t('diet.analysis.counter', { total, current });
  const label = completed
    ? t('diet.analysis.completedLabel')
    : t('diet.analysis.progressLabel');
  const completionTitleRef = useAccessibilityFocus<
    ComponentRef<typeof NativeText>
  >(completion?.focusKey);
  useAnnouncement(completed ? completion.title : several ? counter : label);
  return (
    <View style={styles.content} testID="diet-analysis-progress">
      <ScrollView
        style={styles.viewport}
        contentContainerStyle={styles.viewport}
        testID="diet-analysis-progress-viewport"
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        alwaysBounceVertical={false}
        bounces={false}
        showsVerticalScrollIndicator={false}
        scrollEnabled={scrollEnabled}
        onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
      >
        <View
          style={styles.page}
          testID="diet-analysis-progress-page"
          onLayout={event => setPageHeight(event.nativeEvent.layout.height)}
        >
          <View style={styles.body}>
            <View style={styles.stage} testID="diet-analysis-stage">
              <ClassificationMovingStage
                stage="progress"
                classified={completed ? total : finished}
                total={total}
                saving={false}
                progressRing={{
                  accessibilityLabel: label,
                  testIDPrefix: 'diet-analysis-progress',
                  mode: several || completed ? 'determinate' : 'indeterminate',
                }}
              />
            </View>
            <View style={styles.caption}>
              {several ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.counter}
                  testID="diet-analysis-counter"
                >
                  {counter}
                </Text>
              ) : null}
              {completed ? (
                <View style={styles.completed} testID="diet-analysis-completed">
                  <Text
                    ref={completionTitleRef}
                    style={styles.completedTitle}
                    testID="diet-analysis-completed-title"
                  >
                    {completion.title}
                  </Text>
                  {completion.summary ? (
                    <Text
                      style={styles.photos}
                      testID="diet-analysis-completed-summary"
                    >
                      {completion.summary}
                    </Text>
                  ) : null}
                </View>
              ) : photoCount ? (
                <Text style={styles.photos} testID="diet-analysis-photos">
                  {split
                    ? t('diet.analysis.photosReachedOnDevice', {
                        count: photoCount,
                        done: reached,
                      })
                    : t('diet.analysis.photosAnalyzingOnDevice', {
                        count: photoCount,
                      })}
                </Text>
              ) : null}
            </View>
          </View>
          <AppButton
            disabled={completion?.actionDisabled}
            onPress={onSkip}
            style={styles.skip}
            testID="diet-analysis-skip"
            title={completed ? completion.actionTitle : t('diet.analysis.skip')}
            variant={completed ? 'primary' : 'cancel'}
          />
        </View>
      </ScrollView>
    </View>
  );
}

/** Speaks the status once on entry and again only when the text changes. */
function useAnnouncement(text: string) {
  const spoken = useRef<string | null>(null);
  useEffect(() => {
    if (spoken.current === text) return;
    spoken.current = text;
    AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}

const styles = StyleSheet.create({
  content: { flex: 1, minHeight: 0, paddingBottom: appSpacing.xl },
  viewport: { flexGrow: 1 },
  page: { flexGrow: 1, gap: appSpacing.lg },
  body: { flexGrow: 1, gap: appSpacing.sm },
  stage: { flex: 1, minHeight: 148 },
  caption: {
    alignItems: 'center',
    gap: appSpacing.xs,
  },
  counter: {
    color: appColors.primaryText,
    fontSize: appFontSizes.headline,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    textAlign: 'center',
  },
  photos: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    textAlign: 'center',
  },
  completed: {
    alignItems: 'center',
    gap: appSpacing.xs,
  },
  completedTitle: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
    textAlign: 'center',
  },
  skip: { alignSelf: 'center', maxWidth: 400, width: '100%' },
});
