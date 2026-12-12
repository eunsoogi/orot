import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { MEAL_EXPORT_PHOTO_LIMIT } from './mealPhotoExport';

/**
 * The selection bar under the date header (DESIGN_SPEC 5.2): the chosen meal and photo counts
 * with the 20-photo pill, "이날 전체 선택" or "이날 선택 해제", and, unless the Duo rail carries
 * them, "내보내기" and "취소".
 */
export function DietSelectionBar({
  meals,
  photos,
  dayChosen,
  daySelectable,
  onDelete,
  onToggleDay,
  showsActions,
  exporting,
  onExport,
  onCancel,
}: {
  readonly meals: number;
  readonly photos: number;
  readonly dayChosen: boolean;
  readonly daySelectable: boolean;
  readonly onDelete: () => void;
  readonly onToggleDay: () => void;
  readonly showsActions: boolean;
  readonly exporting: boolean;
  readonly onExport: () => void;
  readonly onCancel: () => void;
}) {
  const full = photos >= MEAL_EXPORT_PHOTO_LIMIT;
  return (
    <View style={styles.bar} testID="diet-selection-bar">
      <View style={styles.row}>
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
      <View style={styles.row}>
        <AppButton
          disabled={!daySelectable || exporting}
          onPress={onToggleDay}
          size="compact"
          testID="diet-select-day-toggle"
          title={t(
            dayChosen ? 'diet.export.clearDay' : 'diet.export.selectDay',
          )}
          variant="secondary"
        />
        <AppButton
          title={t('diet.selection.delete')}
          variant="destructive"
          disabled={!meals || exporting}
          onPress={onDelete}
        />
        {showsActions ? (
          <View style={styles.actions}>
            <AppButton
              accessibilityHint={t('diet.export.executeHint')}
              accessibilityLabel={t('diet.export.executeLabel', {
                meals,
                photos,
              })}
              busy={exporting}
              disabled={photos === 0 || exporting}
              onPress={onExport}
              size="compact"
              testID="diet-export-execute"
              title={t('diet.export.title')}
              variant="primary"
            />
            <AppButton
              accessibilityHint={t('diet.export.cancelHint')}
              disabled={exporting}
              onPress={onCancel}
              size="compact"
              testID="diet-export-cancel"
              title={t('diet.cancel')}
              variant="cancel"
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    gap: appSpacing.md,
    padding: appSpacing.lg,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    justifyContent: 'space-between',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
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
