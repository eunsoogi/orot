import type { MealPhoto } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { appLocaleTag, t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors, resolveAppColors } from '../layout/appColors';
import { appTypography } from '../layout/appTypography';

/** Screen-only decoration. The native export stamper and source pixels are separate. */
export function MealPhotoCaptureStamp({ photo }: { photo: MealPhoto }) {
  const date = new Date(
    Date.parse(photo.capturedAt) + photo.utcOffsetMinutes * 60_000,
  );
  const clock = new Intl.DateTimeFormat(appLocaleTag(), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(date);
  const day = new Intl.DateTimeFormat(appLocaleTag(), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
  return (
    <View
      pointerEvents="none"
      style={styles.center}
      testID="diet-meal-photo-capture-time"
    >
      <AppText
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.ink, styles.clock]}
        testID="diet-meal-capture-clock"
      >
        {clock}
      </AppText>
      <AppText
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.ink, styles.day]}
        testID="diet-meal-capture-date"
      >
        {photo.timeSource === 'imported'
          ? t('diet.detail.photoImportedTime', { time: day })
          : day}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    position: 'absolute',
    top: 0,
    right: 16,
    bottom: 0,
    left: 16,
    justifyContent: 'center',
    alignItems: 'stretch',
  },
  ink: {
    textAlign: 'center',
    color: appColors.onPrimary,
    textShadowColor: resolveAppColors('dark').background,
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  clock: { ...appTypography.display, fontVariant: ['tabular-nums'] },
  day: { ...appTypography.headline, fontWeight: '700' },
});
