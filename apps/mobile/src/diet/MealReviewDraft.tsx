import { mealSlotForLocalTime } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { formatMealTimestamp, slotLabel } from './dietFormat';
import { MealCardPhotos } from './MealCardPhotos';
import { MealReviewEditButton } from './MealReviewEditButton';
import { mealCardStyles as styles } from './mealCardStyles';
import type { MealPhotoFiles } from './mealPhotoNative';
import type { MealDraft } from './mealRegistration';
import { useMealPhotoPager } from './useMealPhotoPager';

/** A suggested meal: the Diet card photos, timestamp and slot, without saved-only controls. */
export function MealReviewDraft({
  draft,
  index,
  files,
  current,
  disabled,
  onSplit,
}: {
  readonly draft: MealDraft;
  readonly index: number;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly current: () => boolean;
  readonly disabled: boolean;
  readonly onSplit: (photoIndex: number) => void;
}) {
  // The earliest photo owns the meal timestamp and slot, just as when it saves.
  const first = [...draft.photos].sort(
    (left, right) => Date.parse(left.capturedAt) - Date.parse(right.capturedAt),
  )[0]!;
  const meal = {
    occurredAt: first.capturedAt,
    utcOffsetMinutes: first.utcOffsetMinutes,
  };
  const slot = slotLabel(
    mealSlotForLocalTime(meal.occurredAt, meal.utcOffsetMinutes),
  );
  const pager = useMealPhotoPager(draft.key, draft.photos, current);
  const count = draft.photos.length;
  return (
    <View style={styles.card} testID={`diet-review-draft-${index}`}>
      <View
        accessible
        accessibilityLabel={[
          formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes),
          t('diet.photoLabel', { index: pager.page + 1, count }),
        ].join(', ')}
        accessibilityActions={
          count > 1
            ? [
                { name: 'previousPhoto', label: t('diet.photoPrevious') },
                { name: 'nextPhoto', label: t('diet.photoNext') },
              ]
            : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'previousPhoto') pager.moveBy(-1);
          if (nativeEvent.actionName === 'nextPhoto') pager.moveBy(1);
        }}
        testID={`diet-review-photo-pager-${index}`}
      >
        <MealCardPhotos
          meal={meal}
          photos={draft.photos}
          files={files}
          pager={pager}
        />
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text accessibilityRole="header" style={styles.slot}>
            {slot}
          </Text>
          {pager.page > 0 ? (
            <View style={editStyles.trailing}>
              <MealReviewEditButton
                action="split"
                disabled={disabled}
                onPress={() => onSplit(pager.page)}
                testID={`diet-review-split-${index}-${pager.page}`}
              />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const editStyles = StyleSheet.create({ trailing: { marginStart: 'auto' } });
