import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { appLocaleTag, t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appFontSizes } from '../layout/appTypography';
import { MEAL_EXPORT_PHOTO_LIMIT } from './mealPhotoExport';

export interface DietSelectionCounts {
  readonly meals: number;
  readonly photos: number;
}

/** Speak the full counts and cap even if they cannot all fit visually. */
export function dietSelectionLabel({
  meals,
  photos,
}: DietSelectionCounts): string {
  return [
    t('diet.export.selectedAnnouncement', { meals, photos }),
    t('diet.export.limitPillLabel', { photos, limit: MEAL_EXPORT_PHOTO_LIMIT }),
  ].join(', ');
}

/** An accessory of the existing date button, never a separate stack row. */
export function DietDateSelectionOverlay({
  date,
  selection: { meals, photos },
}: {
  readonly date: string;
  readonly selection: DietSelectionCounts;
}) {
  const { fontScale } = useWindowDimensions();
  const [{ width, height }, setFrame] = useState({ width: 0, height: 0 });
  const shortDate = new Intl.DateTimeFormat(appLocaleTag(), {
    month: 'numeric',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
  const essential = [
    shortDate,
    t('diet.export.counterCompact', { meals }),
  ].join(' · ');
  const full = [
    essential,
    t('diet.export.limitPill', { photos, limit: MEAL_EXPORT_PHOTO_LIMIT }),
  ].join(' · ');
  const probeKey = JSON.stringify([width, height, fontScale, full]);
  const [fit, setFit] = useState<string>();

  return (
    <View
      onLayout={({ nativeEvent }) => {
        const frame = nativeEvent.layout;
        if (frame.width !== width || frame.height !== height) {
          setFrame({ width: frame.width, height: frame.height });
        }
      }}
      pointerEvents="none"
      style={styles.overlay}
      testID="diet-date-selection-overlay"
    >
      <View testID="diet-selection-bar">
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          numberOfLines={1}
          style={styles.label}
          testID="diet-selection-counter"
        >
          {fit === probeKey ? full : essential}
        </Text>
      </View>
      {width > 0 && height > 0 ? (
        <Text
          key={probeKey}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onTextLayout={({ nativeEvent: { lines } }) => {
            const line = lines[0];
            if (
              lines.length === 1 &&
              line &&
              line.width <= width &&
              line.height <= height
            ) {
              setFit(probeKey);
            }
          }}
          style={[styles.overlay, styles.label, styles.probe]}
          testID="diet-selection-fit-probe"
        >
          {full}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    justifyContent: 'center',
  },
  label: {
    color: appColors.text,
    fontSize: appFontSizes.footnote,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    textAlign: 'center',
  },
  probe: { opacity: 0 },
});
