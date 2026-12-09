import { MEAL_LIMITS } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import {
  useCallback,
  useContext,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { formatMealTimestamp } from './dietFormat';
import { useDietRepository } from './dietSession';
import { MealDetailPhoto } from './MealDetailPhoto';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import { mealPhotoStampKey } from './mealPhotoStamps';
import { useMealPhotoStamps } from './useMealPhotoStamps';

/**
 * The detail frame follows the first photo's shape within 3:4 to 4:3, so portrait and wide
 * photos are shown whole (`contain`) without the frame jumping while swiping.
 */
export function mealDetailFrameRatio(
  photo: { readonly width: number; readonly height: number } | undefined,
): number {
  if (!photo || photo.width <= 0 || photo.height <= 0) return 4 / 3;
  return Math.min(4 / 3, Math.max(3 / 4, photo.width / photo.height));
}

/**
 * Photos of one meal (SPEC 5.1, DESIGN_SPEC area 4.2): swipe through them, add up to five,
 * or take one out. Taking out the last photo asks to delete the meal instead. Each photo shows
 * its stamped copy when one is ready for the meal's current time; making copies that take
 * longer than 300 ms shows "시각 표시 준비 중" below the photos (export design area 7).
 */
export function MealDetailPhotos({
  stored,
  files,
  disabled,
  adding,
  onAdd,
  onRemove,
}: {
  readonly stored: StoredMeal;
  readonly files: Record<string, MealPhotoFiles> | null;
  readonly disabled: boolean;
  readonly adding: boolean;
  readonly onAdd: (remaining: number) => void;
  readonly onRemove: (photoId: string) => void;
}) {
  const { photos } = stored;
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);
  const index = Math.min(page, photos.length - 1);
  const current = photos[index];
  const remaining = MEAL_LIMITS.photosPerMeal - photos.length;
  const pager = useRef<ComponentRef<typeof ScrollView>>(null);
  const stamps = useMealPhotoStamps(useDietRepository(), stored);
  // With Reduce Motion the preparing row stays still text (DESIGN_SPEC 7.1).
  const reduceMotion = useContext(NavigationMotionContext);
  const stampKey = mealPhotoStampKey(stored.meal);
  const timestamp = formatMealTimestamp(
    stored.meal.occurredAt,
    stored.meal.utcOffsetMinutes,
  );
  const [stampedShown, setStampedShown] = useState<Record<string, boolean>>({});
  const onStampedShown = useCallback(
    (photoId: string, shown: boolean) =>
      setStampedShown(previous =>
        previous[photoId] === shown
          ? previous
          : { ...previous, [photoId]: shown },
      ),
    [],
  );
  const frame = { aspectRatio: mealDetailFrameRatio(photos[0]) };
  const showPage = (next: number) => {
    const target = Math.max(0, Math.min(photos.length - 1, next));
    setPage(target);
    pager.current?.scrollTo({ x: target * width, animated: false });
  };
  return (
    <View style={styles.section} testID="diet-meal-photos">
      <View
        accessibilityActions={[
          { name: 'increment', label: t('diet.photoNext') },
          { name: 'decrement', label: t('diet.photoPrevious') },
        ]}
        accessibilityHint={
          current && stampedShown[current.id]
            ? t('diet.photoStampedHint')
            : undefined
        }
        accessibilityLabel={t('diet.photoLabel', {
          index: index + 1,
          count: photos.length,
        })}
        accessibilityRole="adjustable"
        accessible
        onAccessibilityAction={event =>
          showPage(
            index + (event.nativeEvent.actionName === 'increment' ? 1 : -1),
          )
        }
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        style={[styles.pager, frame]}
        testID="diet-meal-photo-pager"
      >
        <ScrollView
          horizontal
          onMomentumScrollEnd={event =>
            width > 0 &&
            setPage(Math.round(event.nativeEvent.contentOffset.x / width))
          }
          pagingEnabled
          ref={pager}
          showsHorizontalScrollIndicator={false}
        >
          {photos.map(photo => (
            <View key={photo.id} style={{ width }}>
              <MealDetailPhoto
                files={files === null ? null : files[photo.id]}
                onStampedShown={onStampedShown}
                photoId={photo.id}
                stamp={stamps.results?.[photo.id] ?? null}
                stampKey={stampKey}
                style={[styles.photo, frame]}
                testID={`diet-meal-photo-${photo.id}`}
                timestamp={timestamp}
              />
            </View>
          ))}
        </ScrollView>
        {photos.length > 1 ? (
          <MealPhotoCapsule
            style={styles.badge}
            text={t('diet.photoPosition', {
              index: index + 1,
              count: photos.length,
            })}
          />
        ) : null}
      </View>
      {stamps.slow ? (
        <View
          accessibilityLiveRegion="polite"
          style={styles.preparing}
          testID="diet-meal-stamp-preparing"
        >
          {reduceMotion ? null : (
            <ActivityIndicator color={appColors.secondary} size="small" />
          )}
          <Text style={styles.hint}>{t('diet.photoStampPreparing')}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        <AppButton
          busy={adding}
          disabled={disabled || remaining <= 0}
          onPress={() => onAdd(remaining)}
          size="compact"
          testID="diet-meal-add-photo"
          title={t('diet.detail.addPhoto')}
          variant="secondary"
        />
        {current ? (
          <AppButton
            disabled={disabled}
            onPress={() => onRemove(current.id)}
            size="compact"
            testID="diet-meal-remove-photo"
            title={t('diet.detail.removePhoto')}
            variant="text"
          />
        ) : null}
      </View>
      {remaining <= 0 ? (
        <Text style={styles.hint}>{t('diet.error.photoLimit')}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.compact },
  pager: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    overflow: 'hidden',
    width: '100%',
  },
  photo: { width: '100%' },
  preparing: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  badge: { right: 12, top: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  hint: { color: appColors.secondary, fontSize: appFontSizes.subhead },
});
