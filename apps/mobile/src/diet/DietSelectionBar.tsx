import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { MEAL_EXPORT_PHOTO_LIMIT } from './mealPhotoExport';

/** Inline totals only; export/cancel remain in the title controls or Duo rail. */
export function DietSelectionBar({
  meals,
  photos,
}: {
  readonly meals: number;
  readonly photos: number;
}) {
  const full = photos >= MEAL_EXPORT_PHOTO_LIMIT;
  return (
    <View style={styles.row} testID="diet-selection-bar">
      <Text style={styles.counter} testID="diet-selection-counter">
        {t('diet.export.counter', { meals, photos })}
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
        <Text style={[styles.pillText, full && styles.pillTextFull]}>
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
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    justifyContent: 'space-between',
  },
  counter: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.callout,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  pill: {
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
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
