import { MEAL_LIMITS } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import { useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import type { MealPhotoFiles } from './mealPhotoNative';
import { MealPhotoCapsule } from './MealPhotoCapsule';
import { MealPhotoView } from './MealPhotoView';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

/**
 * Photos of one meal (SPEC 5.1, DESIGN_SPEC area 4.2): swipe through them, add up to five,
 * or take one out. Taking out the last photo asks to delete the meal instead.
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
        style={styles.pager}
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
              <MealPhotoView
                files={files === null ? null : files[photo.id]}
                style={styles.photo}
                testID={`diet-meal-photo-${photo.id}`}
                variant="display"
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
    aspectRatio: 4 / 3,
    borderRadius: appRadii.card,
    overflow: 'hidden',
    width: '100%',
  },
  photo: { aspectRatio: 4 / 3, width: '100%' },
  badge: { right: 12, top: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  hint: { color: appColors.secondary, fontSize: appFontSizes.subhead },
});
