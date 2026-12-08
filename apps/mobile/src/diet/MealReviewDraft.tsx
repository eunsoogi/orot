import { mealSlotForLocalTime } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { formatMealTimestamp, slotLabel } from './dietFormat';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoView } from './MealPhotoView';
import type { MealDraft } from './mealRegistration';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** The earliest photo sets the suggested meal's time and slot, as saving will. */
export function draftTime(draft: MealDraft) {
  const earliest = [...draft.photos].sort(
    (left, right) => Date.parse(left.capturedAt) - Date.parse(right.capturedAt),
  )[0]!;
  return {
    timestamp: formatMealTimestamp(
      earliest.capturedAt,
      earliest.utcOffsetMinutes,
    ),
    slot: slotLabel(
      mealSlotForLocalTime(earliest.capturedAt, earliest.utcOffsetMinutes),
    ),
  };
}

/** One suggested meal on the registration review: photos, time and slot, split and merge. */
export function MealReviewDraft({
  draft,
  index,
  files,
  canMerge,
  disabled,
  onSplit,
  onMerge,
}: {
  readonly draft: MealDraft;
  readonly index: number;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly canMerge: boolean;
  readonly disabled: boolean;
  readonly onSplit: (photoIndex: number) => void;
  readonly onMerge: () => void;
}) {
  const { timestamp, slot } = draftTime(draft);
  const count = draft.photos.length;
  return (
    <View style={styles.card} testID={`diet-review-draft-${index}`}>
      <Text accessibilityRole="header" style={styles.title}>
        {t('diet.review.meal', { index: index + 1 })}
      </Text>
      <Text style={styles.meta}>{`${timestamp} · ${slot}`}</Text>
      <View style={styles.photos}>
        {draft.photos.map((photo, photoIndex) => (
          <View key={photo.id} style={styles.photo}>
            <MealPhotoView
              files={files === null ? null : files[photo.id]}
              style={styles.thumbnail}
              testID={`diet-review-photo-${photo.id}`}
            />
            <Text
              accessibilityLabel={t('diet.photoLabel', {
                index: photoIndex + 1,
                count,
              })}
              style={styles.position}
            >
              {t('diet.photoPosition', { index: photoIndex + 1, count })}
            </Text>
            {photoIndex > 0 ? (
              <AppButton
                disabled={disabled}
                onPress={() => onSplit(photoIndex)}
                size="compact"
                testID={`diet-review-split-${index}-${photoIndex}`}
                title={t('diet.review.split')}
                variant="text"
              />
            ) : null}
          </View>
        ))}
      </View>
      {index > 0 ? (
        <AppButton
          disabled={disabled || !canMerge}
          onPress={onMerge}
          size="compact"
          testID={`diet-review-merge-${index}`}
          title={t('diet.review.merge')}
          variant="secondary"
        />
      ) : null}
      {index > 0 && !canMerge ? (
        <Text style={styles.meta}>{t('diet.error.photoLimit')}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  meta: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.compact },
  // Only the thumbnail is fixed; its labels take the width large text needs.
  photo: {
    alignItems: 'flex-start',
    gap: appSpacing.xs,
    maxWidth: '100%',
    minWidth: 104,
  },
  thumbnail: { borderRadius: appRadii.md, height: 104, width: 104 },
  position: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    fontVariant: ['tabular-nums'],
  },
});
