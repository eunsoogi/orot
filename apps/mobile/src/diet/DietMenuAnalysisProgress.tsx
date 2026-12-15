import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { SelectedModelControl } from '../layout/SelectedModelControl';
import {
  classificationCircleGeometry,
  ClassificationCircleSlot,
} from '../medicalAppointments/ClassificationCircle';
import { ClassificationProgressRing } from '../medicalAppointments/ClassificationProgressRing';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { MEAL_MENU_RECOGNITION_PHOTO_LIMIT } from './mealMenuRecognitionPhotos';

/**
 * The progress step of the menu analysis screen (DESIGN_SPEC 3.1). One meal shows a
 * turning arc and `'…'` with no invented percentage; two or more meals fill the ring by
 * finished meals and count "식사 N개 중 k개". The recipient stays visible the whole time.
 */
export function DietMenuAnalysisProgress({
  input,
  finished,
  total,
  photoCount,
  onSkip,
}: {
  readonly input: SupportedPhotoInput;
  readonly finished: number;
  readonly total: number;
  /** Photos of the meal being sent now, when known. */
  readonly photoCount: number | null;
  readonly onSkip: () => void;
}) {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [viewportHeight, setViewportHeight] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);
  // A short pane or larger type may overflow; keep the caption and skip reachable together.
  const scrollEnabled = viewportHeight > 0 && pageHeight > viewportHeight + 1;
  const geometry = classificationCircleGeometry(
    bounds.width,
    bounds.height,
    window.fontScale,
  );
  const several = total > 1;
  const current = Math.min(finished + 1, total);
  // Photos of an on-device route never leave this iPhone, so nothing reads as a send.
  const onDevice = input.destination === 'on-device';
  const sending = t(
    onDevice ? 'diet.analysis.analyzingOnDevice' : 'diet.analysis.sending',
    {
      provider: input.providerName,
    },
  );
  useAnnouncement(
    several ? t('diet.analysis.counter', { total, current }) : sending,
  );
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
            <SelectedModelControl
              label={`${t(onDevice ? 'diet.analysis.recipientLabelOnDevice' : 'diet.analysis.recipientLabel')}, ${input.providerName} · ${input.modelName}`}
              local={onDevice}
              name={t('diet.analysis.recipient', {
                provider: input.providerName,
                model: input.modelName,
              })}
              testID="diet-analysis-recipient"
            />
            <View
              style={styles.stage}
              testID="diet-analysis-stage"
              onLayout={event => {
                const { width, height } = event.nativeEvent.layout;
                setBounds({ width, height });
              }}
            >
              {geometry.size > 0 ? (
                <ClassificationCircleSlot
                  size={geometry.size}
                  centerOffset={geometry.centerOffset}
                >
                  <ClassificationProgressRing
                    accessibilityLabel={t('diet.analysis.progressLabel')}
                    classified={finished}
                    mode={several ? 'determinate' : 'indeterminate'}
                    size={geometry.size}
                    testIDPrefix="diet-analysis-progress"
                    total={total}
                  />
                </ClassificationCircleSlot>
              ) : null}
            </View>
            <View style={styles.caption}>
              {several ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.counter}
                  testID="diet-analysis-counter"
                >
                  {t('diet.analysis.counter', { total, current })}
                </Text>
              ) : null}
              <Text style={styles.sending}>{sending}</Text>
              {photoCount ? (
                <Text style={styles.photos} testID="diet-analysis-photos">
                  {photoCount > MEAL_MENU_RECOGNITION_PHOTO_LIMIT
                    ? t(
                        onDevice
                          ? 'diet.analysis.photosFirstThreeOnDevice'
                          : 'diet.analysis.photosFirstThree',
                        { count: photoCount },
                      )
                    : t(
                        onDevice
                          ? 'diet.analysis.photosAnalyzingOnDevice'
                          : 'diet.analysis.photosSending',
                        { count: photoCount },
                      )}
                </Text>
              ) : null}
            </View>
          </View>
          <AppButton
            onPress={onSkip}
            style={styles.skip}
            testID="diet-analysis-skip"
            title={t('diet.analysis.skip')}
            variant="cancel"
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
  sending: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    textAlign: 'center',
  },
  photos: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    textAlign: 'center',
  },
  skip: { alignSelf: 'center', maxWidth: 400, width: '100%' },
});
