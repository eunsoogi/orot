import { Pressable, StyleSheet } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Keep real notice and coverage visible. The same action opens their untruncated text. */
export function ClassificationResultNotice({
  notice,
  summary,
  height,
  compact,
  onPress,
}: {
  readonly notice: string;
  readonly summary: string;
  readonly height: number;
  readonly compact: boolean;
  readonly onPress: () => void;
}) {
  const heading = notice || t('medicalAppointments.reviewResults');
  const maxScale = Math.max(1, (height - 4) / 38);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[heading, summary].filter(Boolean).join(', ')}
      accessibilityHint={t('medicalAppointments.openResultDetails')}
      onPress={onPress}
      style={[styles.button, { height }, compact && styles.compact]}
      testID="classification-result-notice"
    >
      <AppText
        accessibilityRole="header"
        numberOfLines={1}
        // eslint-disable-next-line orot-design/no-dynamic-type-clamping -- Fixed-height banner; tapping opens the unclipped full result and the accessible label holds the whole text.
        maxFontSizeMultiplier={maxScale}
        style={styles.heading}
      >
        {heading}
      </AppText>
      {summary ? (
        <AppText
          numberOfLines={1}
          // eslint-disable-next-line orot-design/no-dynamic-type-clamping -- Fixed-height banner; tapping opens the unclipped full result and the accessible label holds the whole text.
          maxFontSizeMultiplier={maxScale}
          style={styles.coverage}
        >
          {summary}
        </AppText>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { justifyContent: 'center', paddingHorizontal: appSpacing.sm },
  compact: { flex: 1, minWidth: 0 },
  heading: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.subhead,
    fontWeight: '700',
  },
  coverage: {
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
    color: appColors.secondary,
  },
});
