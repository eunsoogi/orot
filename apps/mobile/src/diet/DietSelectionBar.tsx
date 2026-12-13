import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { MEAL_EXPORT_PHOTO_LIMIT } from './mealPhotoExport';

export interface DietSelectionCounts {
  readonly meals: number;
  readonly photos: number;
}

/** Keep full counts and the limit on the date button even when its visual label is compact. */
export function dietSelectionLabel({
  meals,
  photos,
}: DietSelectionCounts): string {
  return [
    t('diet.export.selectedAnnouncement', { meals, photos }),
    t('diet.export.limitPillLabel', { photos, limit: MEAL_EXPORT_PHOTO_LIMIT }),
  ].join(', ');
}

/** A compact accessory of the existing date button, never a separate stack row. */
export function DietSelectionBar({
  meals,
  photos,
  compact,
}: DietSelectionCounts & { readonly compact: boolean }) {
  const full = photos >= MEAL_EXPORT_PHOTO_LIMIT;
  return (
    <View style={styles.row} testID="diet-selection-bar">
      <Text
        adjustsFontSizeToFit
        numberOfLines={1}
        style={styles.counter}
        testID="diet-selection-counter"
      >
        {compact
          ? t('diet.export.counterCompact', { meals })
          : t('diet.export.counter', { meals, photos })}
      </Text>
      <View
        accessible
        accessibilityLabel={t('diet.export.limitPillLabel', {
          photos,
          limit: MEAL_EXPORT_PHOTO_LIMIT,
        })}
        style={[styles.pill, full && styles.pillFull]}
        testID="diet-selection-limit"
      >
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[styles.pillText, full && styles.pillTextFull]}
        >
          {t('diet.export.limitPill', {
            photos,
            limit: MEAL_EXPORT_PHOTO_LIMIT,
          })}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.xs,
    justifyContent: 'center',
  },
  counter: {
    color: appColors.text,
    flexShrink: 1,
    minWidth: 0,
    fontSize: appFontSizes.footnote,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  pill: {
    flexShrink: 1,
    minWidth: 0,
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.xs,
  },
  pillFull: { backgroundColor: appColors.primarySoft },
  pillText: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  pillTextFull: { color: appColors.primaryText },
});
